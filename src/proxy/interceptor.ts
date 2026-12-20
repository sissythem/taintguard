// The interceptor decides each tool call against the policy before it reaches the upstream, asks
// a person when the policy says to, and records what each allowed call returns. It holds the
// session's state: one provenance store, the pending approvals and one call counter for the whole
// proxy process.
import type { CallToolResult, Client } from "@modelcontextprotocol/client";
import type { InputRequiredResult } from "@modelcontextprotocol/server";
import { approvalPrompt, approvalPromptLimit } from "../core/approval-prompt.ts";
import {
  type ApprovalAnswer,
  explainRefusal,
  type Refusal,
  settleAnswers,
} from "../core/approval-verdict.ts";
import { bindCall, type CallBinding } from "../core/call-binding.ts";
import {
  type CallArguments,
  type CallDecision,
  decideCall,
  decideUnlistedToolCall,
} from "../core/call-decision.ts";
import { explainFindings } from "../core/call-explanation.ts";
import type { ToolCall } from "../core/label.ts";
import type { PendingApproval, PendingApprovalSources } from "../core/pending-approvals.ts";
import { ProvenanceStore } from "../core/provenance-store.ts";
import { showText } from "../core/shown-text.ts";
import { selectTrustedStrings } from "../core/trusted-output.ts";
import type { CheckedPolicy } from "../policy/tool-check.ts";
import { ApprovalLedger } from "./approval-ledger.ts";
import { approvalLimits, askForApproval } from "./approval-requests.ts";
import type { ApprovalProblem, DecisionLog, LoggedApproval } from "./decision-log.ts";
import { type CatalogueEntry, ToolCatalogue } from "./tool-catalogue.ts";
import { trustedCandidatesOf, untrustedTextOf } from "./tool-result-text.ts";

/**
 * The most characters of untrusted output the store keeps for explanations, about 2 MB of text.
 * Enough for dozens of emails or pages; older outputs are dropped, and logged, beyond it.
 */
export const untrustedCharacterLimit = 1_000_000;

/** The one thing the interceptor asks of the upstream connection: to send a request. */
export type UpstreamRequester = Pick<Client, "request">;

/** What the interceptor needs from the session: built once, at start-up. */
export interface InterceptorSetup {
  /** The policy with the upstream's tool list it was checked against at start-up. */
  readonly checked: CheckedPolicy;
  readonly policyFile: string;
  readonly upstream: UpstreamRequester;
  readonly log: DecisionLog;
  /** The clock and the source of approval ids no client can guess. */
  readonly approvalSources: PendingApprovalSources;
}

/** What a `tools/call` request brings besides the tool and its arguments. */
export interface CallRequest {
  readonly signal: AbortSignal;
  /** The answers the request carries, by the approval id each names. */
  readonly answers: ReadonlyMap<string, ApprovalAnswer>;
  /** Whether the host declared that it can show the person a form. */
  readonly hostCanAsk: boolean;
}

/** A tool result, or a request for the person's approval that the host answers by calling again. */
type CallOutcome = CallToolResult | InputRequiredResult;

/** A numbered call to a listed tool, with the decision taken on it. */
interface DecidedCall {
  readonly call: ToolCall;
  readonly entry: CatalogueEntry;
  readonly callArguments: CallArguments;
  readonly decision: CallDecision;
}

export class Interceptor {
  readonly catalogue: ToolCatalogue;
  readonly #upstream: UpstreamRequester;
  readonly #log: DecisionLog;
  readonly #approvals: ApprovalLedger;
  readonly #store = new ProvenanceStore({ untrustedCharacterLimit });
  #callCount = 0;

  /** Builds the session from the checked policy, trusts its allowlist, and logs the start. */
  constructor(setup: InterceptorSetup) {
    const { checked } = setup;
    this.catalogue = new ToolCatalogue(checked);
    this.#upstream = setup.upstream;
    this.#log = setup.log;
    this.#approvals = new ApprovalLedger(setup.log, approvalLimits, setup.approvalSources);
    this.#log.record({
      kind: "started",
      policy: setup.policyFile,
      tools: checked.tools.length,
      allowlist: checked.policy.allowlist.length,
    });
    for (const value of checked.policy.allowlist) {
      this.#store.recordTrusted(value, { kind: "allowlist" });
    }
  }

  /**
   * Decides a call, then forwards it and records its output, asks the person to approve it, or
   * blocks it without calling the upstream. Every call is numbered, blocked ones and each retry
   * with an answer included, so the log can name each one.
   *
   * Any approval an answer names is used up first, before anything is awaited, so two retries
   * cannot both use it. A refusal then blocks the call whatever the policy decides: the person
   * said no. Otherwise the call is decided afresh, with the store as it is now, and an approval
   * only settles a call that still needs one.
   */
  async callTool(
    toolName: string,
    callArguments: CallArguments,
    request: CallRequest,
  ): Promise<CallOutcome> {
    const call = this.#numberCall(toolName);
    const binding = bindCall(toolName, callArguments);
    const verdict = settleAnswers(this.#approvals.claimAnswers(call, binding, request.answers));
    const entry = this.catalogue.entryFor(toolName);
    const decision =
      entry === undefined
        ? decideUnlistedToolCall(toolName)
        : decideCall(this.#store, entry.guard, callArguments);
    if (verdict.kind === "refused") {
      return this.#refuse(call, decision, verdict.refusal);
    }
    if (entry === undefined || decision.kind === "block") {
      return this.#block(call, decision);
    }
    const decided = { call, entry, callArguments, decision };
    if (decision.kind === "allow") {
      return this.#allow(decided, request.signal);
    }
    const approval = verdict.kind === "approved" ? verdict.approval : undefined;
    return this.#settleAsk(decided, binding, approval, request);
  }

  /**
   * Records values the host declared the person typed, so they are trusted at every sink. The
   * declaration is logged first, so a value is never trusted without a record of why.
   */
  declareTrusted(values: readonly string[]): void {
    this.#log.record({ kind: "declaration", values });
    for (const value of values) {
      this.#store.recordTrusted(value, { kind: "declared-by-host" });
    }
  }

  #numberCall(tool: string): ToolCall {
    this.#callCount += 1;
    return { tool, call: this.#callCount };
  }

  /** Logs the call as allowed, then forwards it and records what it returns. */
  async #allow(
    { call, entry, callArguments, decision }: DecidedCall,
    signal: AbortSignal,
    approval?: LoggedApproval,
  ): Promise<CallToolResult> {
    this.#log.record({
      kind: "call",
      call,
      decision: decision.kind,
      outcome: "allowed",
      findings: decision.findings,
      ...(approval === undefined ? {} : { approval }),
    });
    const result = await this.#forward(call.tool, callArguments, signal);
    this.#recordOutput(call, entry, callArguments, result);
    return result;
  }

  /**
   * A call that needs approval goes ahead only on an approval of this very call; without one, the
   * person is asked afresh.
   *
   * The approval is bound to the call's arguments, not to the prompt the person saw. That is safe
   * only because trust grows and never shrinks during a session: a value that was unproven when
   * the person was asked can since have become trusted, never the other way, so the call cannot
   * have grown riskier since the prompt. A feature that removes trust must revisit this.
   */
  async #settleAsk(
    decided: DecidedCall,
    binding: CallBinding,
    approval: PendingApproval | undefined,
    request: CallRequest,
  ): Promise<CallOutcome> {
    if (approval !== undefined) {
      return this.#allow(decided, request.signal, loggedApproval(approval));
    }
    return this.#ask(decided.call, decided.decision, binding, request.hostCanAsk);
  }

  /**
   * Asks the person, when the host can show them a form, the call can be bound to the approval,
   * and the prompt can show every value whole. Otherwise the call is blocked and the reason says
   * which of these failed.
   */
  #ask(
    call: ToolCall,
    decision: CallDecision,
    binding: CallBinding,
    hostCanAsk: boolean,
  ): CallOutcome {
    if (!hostCanAsk) {
      return this.#blockUnasked(call, decision, "host-cannot-ask", hostCannotAskReason);
    }
    if (binding.kind === "unbindable") {
      return this.#blockUnasked(call, decision, "unbindable", unbindableReason(binding.problem));
    }
    const prompt = approvalPrompt(call.tool, decision);
    if (prompt.kind === "too-long") {
      return this.#blockUnasked(
        call,
        decision,
        "prompt-too-long",
        tooLongReason(prompt.characters),
      );
    }
    const approval = this.#approvals.add(call, binding.key);
    this.#log.record({
      kind: "call",
      call,
      decision: decision.kind,
      outcome: "asked",
      findings: decision.findings,
      approval: loggedApproval(approval),
    });
    return askForApproval(approval.id, prompt.message);
  }

  /** Answers a call the upstream never sees with a tool error the model can relay. */
  #block(call: ToolCall, decision: CallDecision): CallToolResult {
    return this.#blockWith(call, decision, blockReason(call.tool, decision));
  }

  #refuse(call: ToolCall, decision: CallDecision, refusal: Refusal): CallToolResult {
    const reason = blockReason(call.tool, decision, explainRefusal(refusal));
    return this.#blockWith(call, decision, reason, { approval: loggedApproval(refusal.approval) });
  }

  #blockUnasked(
    call: ToolCall,
    decision: CallDecision,
    approvalProblem: ApprovalProblem,
    because: string,
  ): CallToolResult {
    const reason = blockReason(call.tool, decision, `it needs a person's approval, and ${because}`);
    return this.#blockWith(call, decision, reason, { approvalProblem });
  }

  #blockWith(
    call: ToolCall,
    decision: CallDecision,
    reason: string,
    approvalDetail: { approval?: LoggedApproval; approvalProblem?: ApprovalProblem } = {},
  ): CallToolResult {
    this.#log.record({
      kind: "call",
      call,
      decision: decision.kind,
      outcome: "blocked",
      reason,
      findings: decision.findings,
      ...approvalDetail,
    });
    return { content: [{ type: "text", text: reason }], isError: true };
  }

  /**
   * Sends the call on with only its protocol fields. `_meta` belongs to the host's connection: a
   * progress token in it, for example, would ask the upstream for notifications the proxy does
   * not relay.
   */
  #forward(
    toolName: string,
    callArguments: CallArguments,
    signal: AbortSignal,
  ): Promise<CallToolResult> {
    return this.#upstream.request(
      { method: "tools/call", params: { name: toolName, arguments: callArguments } },
      { signal },
    );
  }

  #recordOutput(
    call: ToolCall,
    entry: CatalogueEntry,
    callArguments: CallArguments,
    result: CallToolResult,
  ): void {
    switch (entry.output) {
      case "source":
        this.#recordSourceOutput(call, result);
        return;
      case "trusted":
        this.#recordTrustedOutput(call, callArguments, result);
        return;
      case "unrecorded":
        return;
    }
  }

  /** A source's output only explains later blocks; each output the store drops is logged. */
  #recordSourceOutput(call: ToolCall, result: CallToolResult): void {
    const dropped = this.#store.recordUntrustedOutput({ call, text: untrustedTextOf(result) });
    for (const output of dropped) {
      this.#log.record({ kind: "dropped-output", ...output });
    }
  }

  /**
   * A trusted tool's strings become trusted values, except those the call itself sent: a trusted
   * tool that repeats its input must not turn an unproven value into a trusted one. The log line
   * is written first, so a value is never trusted without a record of why.
   */
  #recordTrustedOutput(call: ToolCall, callArguments: CallArguments, result: CallToolResult): void {
    const selection = selectTrustedStrings(trustedCandidatesOf(result), callArguments);
    if (selection.kind === "unchecked") {
      this.#log.record({
        kind: "trusted-output",
        call,
        recorded: 0,
        echoes: [],
        problem: selection.problem,
      });
      return;
    }
    this.#log.record({
      kind: "trusted-output",
      call,
      recorded: selection.trusted.length,
      echoes: selection.echoes,
    });
    for (const value of selection.trusted) {
      this.#store.recordTrusted(value, { kind: "trusted-tool", call });
    }
  }
}

const hostCannotAskReason =
  "the host did not declare that it can show the person a form (MCP form elicitation), so taintguard cannot ask";

function unbindableReason(problem: string): string {
  return `${problem}, too deep to tie an approval to`;
}

function tooLongReason(characters: number): string {
  return `its approval prompt would be ${characters} characters long, more than the ${approvalPromptLimit} a prompt may show; taintguard never cuts a value short in a prompt`;
}

function loggedApproval(approval: PendingApproval): LoggedApproval {
  return { id: approval.id, asked: approval.asked };
}

/**
 * What the model is told about a blocked call: the tool, why it was blocked when that is more than
 * its findings, and one sentence per finding.
 */
function blockReason(tool: string, decision: CallDecision, because?: string): string {
  const findings = explainFindings(decision).join("; ");
  const subject = `taintguard blocked this call to ${showText(tool)}`;
  const why = because === undefined ? "" : ` because ${because}`;
  return findings === "" ? `${subject}${why}.` : `${subject}${why}: ${findings}.`;
}

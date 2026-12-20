// The interceptor decides each tool call against the policy before it reaches the upstream, and
// records what each allowed call returns. It holds the session's state: one provenance store and
// one call counter for the whole proxy process.
import type { CallToolResult, Client } from "@modelcontextprotocol/client";
import {
  type CallArguments,
  type CallDecision,
  decideCall,
  decideUnlistedToolCall,
} from "../core/call-decision.ts";
import { explainFindings } from "../core/call-explanation.ts";
import type { ToolCall } from "../core/label.ts";
import { ProvenanceStore } from "../core/provenance-store.ts";
import { selectTrustedStrings } from "../core/trusted-output.ts";
import type { CheckedPolicy } from "../policy/tool-check.ts";
import type { DecisionLog } from "./decision-log.ts";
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
}

export class Interceptor {
  readonly catalogue: ToolCatalogue;
  readonly #upstream: UpstreamRequester;
  readonly #log: DecisionLog;
  readonly #store = new ProvenanceStore({ untrustedCharacterLimit });
  #callCount = 0;

  /** Builds the session from the checked policy, trusts its allowlist, and logs the start. */
  constructor(setup: InterceptorSetup) {
    const { checked } = setup;
    this.catalogue = new ToolCatalogue(checked);
    this.#upstream = setup.upstream;
    this.#log = setup.log;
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
   * Decides a call, then forwards it and records its output, or blocks it without calling the
   * upstream. Every call is numbered, blocked ones included, so the log can name each one.
   */
  async callTool(
    toolName: string,
    callArguments: CallArguments,
    signal: AbortSignal,
  ): Promise<CallToolResult> {
    const call = this.#numberCall(toolName);
    const entry = this.catalogue.entryFor(toolName);
    if (entry === undefined) {
      return this.#block(call, decideUnlistedToolCall(toolName));
    }
    const decision = decideCall(this.#store, entry.guard, callArguments);
    if (decision.kind !== "allow") {
      return this.#block(call, decision);
    }
    this.#log.record({
      kind: "call",
      call,
      decision: "allow",
      outcome: "allowed",
      findings: decision.findings,
    });
    const result = await this.#forward(toolName, callArguments, signal);
    this.#recordOutput(call, entry, callArguments, result);
    return result;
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

  /**
   * Answers a call the upstream never sees with a tool error the model can relay. Until approvals
   * are built, a call that needs one is blocked too, and its log line still says `ask`.
   */
  #block(call: ToolCall, decision: CallDecision): CallToolResult {
    const reason = blockReason(call.tool, decision);
    this.#log.record({
      kind: "call",
      call,
      decision: decision.kind,
      outcome: "blocked",
      reason,
      findings: decision.findings,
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

/**
 * What the model is told about a blocked call. An `ask` decision says the call needs a person's
 * approval, which this version cannot ask for yet, so the model can tell the person why.
 */
function blockReason(tool: string, decision: CallDecision): string {
  const findings = explainFindings(decision).join("; ");
  const subject = `taintguard blocked this call to ${JSON.stringify(tool)}`;
  if (decision.kind === "ask") {
    return `${subject} because it needs a person's approval, and this version of taintguard cannot ask for one yet: ${findings}.`;
  }
  return `${subject}: ${findings}.`;
}

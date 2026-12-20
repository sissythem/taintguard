// The session's pending approvals, with a log line for everything that happens to one: each answer
// and what it named, and each approval dropped unanswered. An approval is logged before it is
// acted on, as every decision is.
import type { AnsweredClaim, ApprovalAnswer } from "../core/approval-verdict.ts";
import type { CallBinding } from "../core/call-binding.ts";
import type { ToolCall } from "../core/label.ts";
import {
  type ApprovalClaim,
  type PendingApproval,
  type PendingApprovalLimits,
  type PendingApprovalSources,
  PendingApprovals,
} from "../core/pending-approvals.ts";
import type { DecisionLog } from "./decision-log.ts";

/** The longest id that names nothing pending the log copies; a proxy id is 36 characters. */
export const loggedIdLimit = 64;

/** How many answers naming nothing pending one call logs one by one. */
export const unknownAnswersLogged = 8;

export class ApprovalLedger {
  readonly #pending: PendingApprovals;
  readonly #log: DecisionLog;

  constructor(log: DecisionLog, limits: PendingApprovalLimits, sources: PendingApprovalSources) {
    this.#pending = new PendingApprovals(limits, sources);
    this.#log = log;
  }

  /**
   * Claims the approval each answer names, so none can be used again, and logs each answer with
   * what it named. Every claim is made before any line is written, so a failed write cannot leave
   * an approval to be used later.
   *
   * The ids are the client's, so the log is kept small whatever it sends: an id that names nothing
   * pending is cut short, and past `unknownAnswersLogged` such answers only their count is logged.
   * Ids that name an approval are the proxy's own, and at most `capacity` of them exist.
   */
  claimAnswers(
    call: ToolCall,
    binding: CallBinding,
    answers: ReadonlyMap<string, ApprovalAnswer>,
  ): AnsweredClaim[] {
    const answered = [...answers].map(([id, answer]) => ({
      claim: this.#pending.claim(id, binding),
      answer,
    }));
    let unknown = 0;
    for (const { claim, answer } of answered) {
      if (claim.kind === "unknown") {
        unknown += 1;
        if (unknown > unknownAnswersLogged) {
          continue;
        }
      }
      this.#log.record({ kind: "approval-answer", call, answer, ...namedBy(claim) });
    }
    if (unknown > unknownAnswersLogged) {
      this.#log.record({
        kind: "approval-answers-unlogged",
        call,
        unknown: unknown - unknownAnswersLogged,
      });
    }
    return answered;
  }

  /** Holds a new approval for a call, and logs each approval dropped to make room for it. */
  add(call: ToolCall, binding: string): PendingApproval {
    const { approval, dropped } = this.#pending.add(call, binding);
    for (const { approval: droppedApproval, reason } of dropped) {
      this.#log.record({
        kind: "approval-dropped",
        approval: droppedApproval.id,
        asked: droppedApproval.asked,
        reason,
      });
    }
    return approval;
  }
}

function namedBy(claim: ApprovalClaim): {
  approval: string;
  approvalLength?: number;
  named: ApprovalClaim["kind"];
  asked?: ToolCall;
} {
  if (claim.kind !== "unknown") {
    return { approval: claim.approval.id, named: claim.kind, asked: claim.approval.asked };
  }
  if (claim.id.length <= loggedIdLimit) {
    return { approval: claim.id, named: claim.kind };
  }
  return {
    approval: claim.id.slice(0, loggedIdLimit),
    approvalLength: claim.id.length,
    named: claim.kind,
  };
}

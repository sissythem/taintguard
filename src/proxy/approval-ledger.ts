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
    for (const { claim, answer } of answered) {
      this.#log.record({ kind: "approval-answer", call, answer, ...namedBy(claim) });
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
  named: ApprovalClaim["kind"];
  asked?: ToolCall;
} {
  if (claim.kind === "unknown") {
    return { approval: claim.id, named: claim.kind };
  }
  return { approval: claim.approval.id, named: claim.kind, asked: claim.approval.asked };
}

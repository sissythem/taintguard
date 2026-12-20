// What the answers a call arrived with mean for it. Only an explicit approval, for an approval
// asked for this very call, forwards it; any other answer to a pending approval blocks it.
import type { ApprovalClaim, PendingApproval } from "./pending-approvals.ts";
import { showText } from "./shown-text.ts";

/**
 * What the person, or the client speaking for them, answered. `approved` is an accepted prompt
 * with `approve: true`; `not-approved` an accepted prompt with `approve: false`; `wrong-shape` an
 * answer that is not one the prompt asked for.
 */
export type ApprovalAnswer = "approved" | "not-approved" | "declined" | "cancelled" | "wrong-shape";

/** Every answer but an approval. */
type RefusingAnswer = Exclude<ApprovalAnswer, "approved">;

/** One answer, and the pending approval its id named. */
export interface AnsweredClaim {
  readonly claim: ApprovalClaim;
  readonly answer: ApprovalAnswer;
}

/**
 * Why a call is blocked on its answers: an answer named the approval asked for another call, or
 * the approval asked for this call was answered with anything but an approval.
 */
export type Refusal =
  | { readonly kind: "other-call"; readonly approval: PendingApproval }
  | {
      readonly kind: "refused-answer";
      readonly approval: PendingApproval;
      readonly answer: RefusingAnswer;
    };

/**
 * `approved`: forward the call if it still needs approval. `refused`: block it. `unanswered`: no
 * answer named a held approval, so the call is decided as if none came.
 */
type ApprovalVerdict =
  | { readonly kind: "approved"; readonly approval: PendingApproval }
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "unanswered" };

/**
 * Settles a call on the answers it arrived with. Answers naming no held approval, or an expired
 * one, are ignored. A refusal outweighs an approval, so an answer for another call, or a decline,
 * blocks even beside an approval of this call. A refusal blocks whatever the policy now decides;
 * an approval counts only if the call still needs one.
 */
export function settleAnswers(answered: readonly AnsweredClaim[]): ApprovalVerdict {
  const refusal = answered.map(refusalOf).find((found) => found !== undefined);
  if (refusal !== undefined) {
    return { kind: "refused", refusal };
  }
  for (const { claim, answer } of answered) {
    if (claim.kind === "this-call" && answer === "approved") {
      return { kind: "approved", approval: claim.approval };
    }
  }
  return { kind: "unanswered" };
}

/** Why a refused call was blocked, in words the model can relay to the person. */
export function explainRefusal(refusal: Refusal): string {
  if (refusal.kind === "other-call") {
    const asked = refusal.approval.asked;
    return `the answer it carried was for the approval asked for another call (${showText(asked.tool)}, call ${asked.call}), which is now used up`;
  }
  switch (refusal.answer) {
    case "not-approved":
      return "the person did not approve it";
    case "declined":
      return "the person declined to approve it";
    case "cancelled":
      return "the person cancelled the approval prompt";
    case "wrong-shape":
      return "the answer to its approval prompt was not the yes or no taintguard asked for";
  }
}

function refusalOf({ claim, answer }: AnsweredClaim): Refusal | undefined {
  if (claim.kind === "other-call") {
    return { kind: "other-call", approval: claim.approval };
  }
  if (claim.kind === "this-call" && answer !== "approved") {
    return { kind: "refused-answer", approval: claim.approval, answer };
  }
  return undefined;
}

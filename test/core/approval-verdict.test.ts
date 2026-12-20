import { describe, expect, it } from "vitest";
import {
  type AnsweredClaim,
  type ApprovalAnswer,
  explainRefusal,
  settleAnswers,
} from "../../src/core/approval-verdict.ts";
import type { PendingApproval } from "../../src/core/pending-approvals.ts";

const approval: PendingApproval = {
  id: "id-1",
  asked: { tool: "send_message", call: 1 },
  binding: "send_message:a",
  askedAt: 0,
};
const otherApproval: PendingApproval = {
  ...approval,
  id: "id-2",
  asked: { tool: "forecast", call: 2 },
};

function forThisCall(answer: ApprovalAnswer): AnsweredClaim {
  return { claim: { kind: "this-call", approval }, answer };
}

describe("settleAnswers", () => {
  it("approves a call whose own approval was answered with a yes", () => {
    expect(settleAnswers([forThisCall("approved")])).toEqual({ kind: "approved", approval });
  });

  it.each(["not-approved", "declined", "cancelled", "wrong-shape"] as const)(
    "refuses a call whose own approval was answered %s",
    (answer) => {
      expect(settleAnswers([forThisCall(answer)])).toEqual({
        kind: "refused",
        refusal: { kind: "refused-answer", approval, answer },
      });
    },
  );

  it("refuses a call that carries a yes for another call's approval", () => {
    const answered: AnsweredClaim = {
      claim: { kind: "other-call", approval: otherApproval },
      answer: "approved",
    };

    expect(settleAnswers([answered])).toEqual({
      kind: "refused",
      refusal: { kind: "other-call", approval: otherApproval },
    });
  });

  it("refuses a call that carries a yes for itself beside one for another call", () => {
    const answered: AnsweredClaim[] = [
      forThisCall("approved"),
      { claim: { kind: "other-call", approval: otherApproval }, answer: "approved" },
    ];

    expect(settleAnswers(answered).kind).toBe("refused");
  });

  it("ignores answers that name no pending approval, or an expired one", () => {
    const answered: AnsweredClaim[] = [
      { claim: { kind: "unknown", id: "id-guessed" }, answer: "approved" },
      { claim: { kind: "expired", approval }, answer: "approved" },
    ];

    expect(settleAnswers(answered)).toEqual({ kind: "unanswered" });
  });
});

describe("explainRefusal", () => {
  it("names the call the other approval was asked for", () => {
    expect(explainRefusal({ kind: "other-call", approval: otherApproval })).toBe(
      'the answer it carried was for the approval asked for another call ("forecast", call 2), which is now used up',
    );
  });
});

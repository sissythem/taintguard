import { describe, expect, it } from "vitest";
import { PendingApprovals } from "../../src/core/pending-approvals.ts";
import { approvalLimits, inputRequiredOptions } from "../../src/proxy/approval-requests.ts";

const tenMinutes = 10 * 60 * 1000;
const asked = { tool: "send_message", call: 1 };
const thisCall = { kind: "bound", key: "send_message:a" } as const;

/** A store with the proxy's own limits and a clock the test sets. */
function storeAt(clock: { now: number }): PendingApprovals {
  let issued = 0;
  return new PendingApprovals(approvalLimits, {
    now: () => clock.now,
    newId: () => {
      issued += 1;
      return `id-${issued}`;
    },
  });
}

describe("the approval limits", () => {
  it("hold 64 approvals for ten minutes each", () => {
    expect(approvalLimits).toEqual({ capacity: 64, lifetimeMs: tenMinutes });
  });

  it("give the SDK the same ten minutes, eight rounds and the 2025 shim", () => {
    expect(inputRequiredOptions).toEqual({
      maxRounds: 8,
      roundTimeoutMs: approvalLimits.lifetimeMs,
      legacyShim: true,
    });
  });

  it("let an approval be used just before ten minutes, and not at ten minutes", () => {
    const clock = { now: 0 };
    const store = storeAt(clock);
    const early = store.add(asked, thisCall.key).approval;
    const late = store.add(asked, thisCall.key).approval;

    clock.now = tenMinutes - 1;
    expect(store.claim(early.id, thisCall).kind).toBe("this-call");
    clock.now = tenMinutes;
    expect(store.claim(late.id, thisCall).kind).toBe("expired");
  });
});

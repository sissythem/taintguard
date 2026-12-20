import { describe, expect, it } from "vitest";
import type { CallBinding } from "../../src/core/call-binding.ts";
import { PendingApprovals } from "../../src/core/pending-approvals.ts";

const lifetimeMs = 600_000;
const firstCall = { tool: "send_message", call: 1 };
const secondCall = { tool: "send_message", call: 2 };
const thisCall: CallBinding = { kind: "bound", key: "send_message:a" };
const otherCall: CallBinding = { kind: "bound", key: "send_message:b" };

/** A store with a clock the test moves and ids numbered in order. */
function storeWith(capacity = 64) {
  const clock = { now: 0 };
  let issued = 0;
  const store = new PendingApprovals(
    { capacity, lifetimeMs },
    {
      now: () => clock.now,
      newId: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
  );
  return { store, clock };
}

describe("PendingApprovals", () => {
  it("lets an answer for the call an approval was asked for claim it", () => {
    const { store } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");

    expect(store.claim(approval.id, thisCall)).toEqual({ kind: "this-call", approval });
  });

  it("lets an approval be claimed only once", () => {
    const { store } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");
    store.claim(approval.id, thisCall);

    expect(store.claim(approval.id, thisCall)).toEqual({ kind: "unknown", id: approval.id });
  });

  it("uses up an approval claimed by an answer for another call", () => {
    const { store } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");

    expect(store.claim(approval.id, otherCall)).toEqual({ kind: "other-call", approval });
    expect(store.claim(approval.id, thisCall).kind).toBe("unknown");
  });

  it("matches no approval for a call that cannot be bound", () => {
    const { store } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");

    expect(store.claim(approval.id, { kind: "unbindable", problem: "too deep" }).kind).toBe(
      "other-call",
    );
  });

  it("names no approval for an id it never gave", () => {
    const { store } = storeWith();
    store.add(firstCall, "send_message:a");

    expect(store.claim("id-guessed", thisCall)).toEqual({ kind: "unknown", id: "id-guessed" });
  });

  it("reports an approval claimed once its lifetime has passed as expired, and uses it up", () => {
    const { store, clock } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");
    clock.now = lifetimeMs;

    expect(store.claim(approval.id, thisCall)).toEqual({ kind: "expired", approval });
    expect(store.claim(approval.id, thisCall).kind).toBe("unknown");
  });

  it("still lets an approval be claimed just before its lifetime ends", () => {
    const { store, clock } = storeWith();
    const { approval } = store.add(firstCall, "send_message:a");
    clock.now = lifetimeMs - 1;

    expect(store.claim(approval.id, thisCall).kind).toBe("this-call");
  });

  it("drops expired approvals when a new one is added, and reports them", () => {
    const { store, clock } = storeWith();
    const { approval: old } = store.add(firstCall, "send_message:a");
    clock.now = lifetimeMs;

    const { dropped } = store.add(secondCall, "send_message:b");

    expect(dropped).toEqual([{ approval: old, reason: "expired" }]);
  });

  it("drops the oldest approval when full, and reports it", () => {
    const { store } = storeWith(2);
    const { approval: oldest } = store.add(firstCall, "send_message:a");
    store.add(secondCall, "send_message:b");

    const { dropped } = store.add({ tool: "send_message", call: 3 }, "send_message:c");

    expect(dropped).toEqual([{ approval: oldest, reason: "full" }]);
    expect(store.claim(oldest.id, thisCall).kind).toBe("unknown");
  });

  it("refuses an id source that repeats an id still pending", () => {
    const store = new PendingApprovals(
      { capacity: 4, lifetimeMs },
      { now: () => 0, newId: () => "same" },
    );
    store.add(firstCall, "send_message:a");

    expect(() => store.add(secondCall, "send_message:b")).toThrow("already in use");
  });

  it.each([
    { limits: { capacity: 0, lifetimeMs } },
    { limits: { capacity: 1.5, lifetimeMs } },
    { limits: { capacity: 1, lifetimeMs: 0 } },
  ])("refuses limits $limits", ({ limits }) => {
    expect(() => new PendingApprovals(limits, { now: () => 0, newId: () => "x" })).toThrow(
      RangeError,
    );
  });
});

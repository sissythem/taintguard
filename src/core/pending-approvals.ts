// The approvals the proxy has asked a person for and not yet seen answered. Each is bound to the
// exact call it was asked for and used at most once. The answer comes back through the client,
// which may be hostile, so an answer only counts when it names an approval held here, by an id
// the proxy chose, and the call it arrives with binds the same as the call it was asked for.
import type { CallBinding } from "./call-binding.ts";
import type { ToolCall } from "./label.ts";

export interface PendingApprovalLimits {
  /** The most approvals waiting for an answer at once. Adding one more drops the oldest. */
  readonly capacity: number;
  /** How long after it was asked an approval may still be answered, in milliseconds. */
  readonly lifetimeMs: number;
}

/** What the store needs from outside: the time, and a source of ids no client can guess. */
export interface PendingApprovalSources {
  /** The current time in milliseconds, as `Date.now` gives it. */
  readonly now: () => number;
  /** A new, unguessable id, such as a random UUID. */
  readonly newId: () => string;
}

/** An approval asked for and not yet answered. */
export interface PendingApproval {
  readonly id: string;
  /** The call it was asked for, as the log numbers it. */
  readonly asked: ToolCall;
  /** That call's canonical form; an answer counts only for a call that binds the same. */
  readonly binding: string;
  readonly askedAt: number;
}

/** An approval no longer held, and why: it was not answered in time, or the store was full. */
export interface DroppedApproval {
  readonly approval: PendingApproval;
  readonly reason: "expired" | "full";
}

/**
 * What an answer's id names. `unknown`: no approval held here, whether it never existed, was
 * already used or was dropped. `expired`: one asked too long ago. `other-call`: one asked for a
 * different call. `this-call`: one asked for this very call.
 */
export type ApprovalClaim =
  | { readonly kind: "unknown"; readonly id: string }
  | { readonly kind: "expired"; readonly approval: PendingApproval }
  | { readonly kind: "other-call"; readonly approval: PendingApproval }
  | { readonly kind: "this-call"; readonly approval: PendingApproval };

/**
 * Pending approvals, oldest first. Expiry is checked whenever an approval is added or claimed, so
 * no timer is needed: an expired approval cannot be used, and it is reported once it is noticed.
 */
export class PendingApprovals {
  readonly #limits: PendingApprovalLimits;
  readonly #sources: PendingApprovalSources;
  // A `Map` keeps insertion order, so its first entry is always the oldest approval.
  readonly #pending = new Map<string, PendingApproval>();

  constructor(limits: PendingApprovalLimits, sources: PendingApprovalSources) {
    if (!Number.isSafeInteger(limits.capacity) || limits.capacity <= 0) {
      throw new RangeError(`The capacity must be a positive integer, not ${limits.capacity}.`);
    }
    if (!Number.isFinite(limits.lifetimeMs) || limits.lifetimeMs <= 0) {
      throw new RangeError(`The lifetime must be a positive number, not ${limits.lifetimeMs}.`);
    }
    this.#limits = limits;
    this.#sources = sources;
  }

  /**
   * Holds a new approval for a call and returns it with every approval dropped to make room:
   * those expired first, then the oldest while the store is full.
   */
  add(asked: ToolCall, binding: string): { approval: PendingApproval; dropped: DroppedApproval[] } {
    const dropped = [...this.#dropExpired(), ...this.#dropOldestWhileFull()];
    const approval = { id: this.#newUniqueId(), asked, binding, askedAt: this.#sources.now() };
    this.#pending.set(approval.id, approval);
    return { approval, dropped };
  }

  /**
   * Looks up the approval an answer names and removes it, whatever it turns out to be, so an
   * approval is used at most once even when two answers name it. `binding` is the call the answer
   * arrived with; a call that cannot be bound matches no approval.
   */
  claim(id: string, binding: CallBinding): ApprovalClaim {
    const approval = this.#pending.get(id);
    if (approval === undefined) {
      return { kind: "unknown", id };
    }
    this.#pending.delete(id);
    if (this.#hasExpired(approval)) {
      return { kind: "expired", approval };
    }
    if (binding.kind === "bound" && binding.key === approval.binding) {
      return { kind: "this-call", approval };
    }
    return { kind: "other-call", approval };
  }

  #dropExpired(): DroppedApproval[] {
    const dropped: DroppedApproval[] = [];
    for (const approval of this.#pending.values()) {
      // Every approval has the same lifetime, so once one has not expired, no newer one has.
      if (!this.#hasExpired(approval)) {
        break;
      }
      this.#pending.delete(approval.id);
      dropped.push({ approval, reason: "expired" });
    }
    return dropped;
  }

  #dropOldestWhileFull(): DroppedApproval[] {
    const dropped: DroppedApproval[] = [];
    for (const approval of this.#pending.values()) {
      if (this.#pending.size < this.#limits.capacity) {
        break;
      }
      this.#pending.delete(approval.id);
      dropped.push({ approval, reason: "full" });
    }
    return dropped;
  }

  #hasExpired(approval: PendingApproval): boolean {
    return this.#sources.now() - approval.askedAt >= this.#limits.lifetimeMs;
  }

  /** An id that collides with one already held would let one answer settle two calls. */
  #newUniqueId(): string {
    const id = this.#sources.newId();
    if (this.#pending.has(id)) {
      throw new Error("The id source returned an id that is already in use.");
    }
    return id;
  }
}

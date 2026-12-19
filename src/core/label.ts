// A label says where a value came from. Decisions look only at whether a label is trusted; the
// reasons and origins it carries are there so a log line or an approval prompt can say why.
import { assertNever } from "./assert-never.ts";
import type { NonEmpty } from "./non-empty.ts";

/**
 * One tool call in a session. The caller numbers its calls, so the core needs no counter or
 * clock of its own and the same session always produces the same labels.
 */
export interface ToolCall {
  readonly tool: string;
  readonly call: number;
}

/** Why a value is trusted. */
export type TrustReason =
  | { readonly kind: "declared-by-host" }
  | { readonly kind: "allowlist" }
  | { readonly kind: "trusted-tool"; readonly call: ToolCall };

/**
 * Where an untrusted value came from. `unknown` is a value nobody proved trusted and no stored
 * output explains: it is untrusted because fail closed means unproven is untrusted.
 */
export type UntrustedOrigin =
  { readonly kind: "tool-output"; readonly call: ToolCall } | { readonly kind: "unknown" };

export interface TrustedLabel {
  readonly kind: "trusted";
  readonly reasons: NonEmpty<TrustReason>;
}

export interface UntrustedLabel {
  readonly kind: "untrusted";
  readonly origins: NonEmpty<UntrustedOrigin>;
}

export type Label = TrustedLabel | UntrustedLabel;

export function trusted(reason: TrustReason): TrustedLabel {
  return { kind: "trusted", reasons: [reason] };
}

export function untrusted(origin: UntrustedOrigin): UntrustedLabel {
  return { kind: "untrusted", origins: [origin] };
}

/**
 * The label of a value built from several others: the least trusted wins. Untrusted inputs keep
 * every origin, so the explanation names each source; trusted inputs keep every reason. It takes
 * at least one label, because a value built from nothing has no label to give it.
 */
export function combineLabels(first: Label, ...rest: readonly Label[]): Label {
  return rest.reduce(combinePair, first);
}

function combinePair(left: Label, right: Label): Label {
  if (left.kind === "untrusted" && right.kind === "untrusted") {
    return { kind: "untrusted", origins: distinct(left.origins, right.origins, originKey) };
  }
  if (left.kind === "untrusted") {
    return left;
  }
  if (right.kind === "untrusted") {
    return right;
  }
  return { kind: "trusted", reasons: distinct(left.reasons, right.reasons, reasonKey) };
}

/** Joins two lists, keeping the first of any items with the same key. */
function distinct<T>(
  first: NonEmpty<T>,
  second: readonly T[],
  keyOf: (item: T) => string,
): NonEmpty<T> {
  const [head, ...tail] = first;
  const kept: [T, ...T[]] = [head];
  const seen = new Set([keyOf(head)]);
  for (const item of [...tail, ...second]) {
    const key = keyOf(item);
    if (!seen.has(key)) {
      seen.add(key);
      kept.push(item);
    }
  }
  return kept;
}

function originKey(origin: UntrustedOrigin): string {
  switch (origin.kind) {
    case "tool-output":
      return `tool-output:${callKey(origin.call)}`;
    case "unknown":
      return "unknown";
    default:
      return assertNever(origin);
  }
}

function reasonKey(reason: TrustReason): string {
  switch (reason.kind) {
    case "trusted-tool":
      return `trusted-tool:${callKey(reason.call)}`;
    case "declared-by-host":
    case "allowlist":
      return reason.kind;
    default:
      return assertNever(reason);
  }
}

function callKey(call: ToolCall): string {
  return JSON.stringify([call.tool, call.call]);
}

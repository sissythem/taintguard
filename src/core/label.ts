// A label says where a value came from. Decisions look only at whether a label is trusted; the
// reasons and origins it carries are there so a log line or an approval prompt can say why.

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
  readonly reasons: readonly TrustReason[];
}

export interface UntrustedLabel {
  readonly kind: "untrusted";
  readonly origins: readonly UntrustedOrigin[];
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
  const labels = [first, ...rest];
  const untrustedLabels = labels.filter((label) => label.kind === "untrusted");
  if (untrustedLabels.length > 0) {
    const origins = untrustedLabels.flatMap((label) => label.origins);
    return { kind: "untrusted", origins: distinct(origins, originKey) };
  }
  const reasons = labels.flatMap((label) => (label.kind === "trusted" ? label.reasons : []));
  return { kind: "trusted", reasons: distinct(reasons, reasonKey) };
}

/** Keeps one of each item, in first-seen order. Items with the same key are equal. */
function distinct<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  return [...new Map(items.map((item) => [keyOf(item), item])).values()];
}

function originKey(origin: UntrustedOrigin): string {
  return origin.kind === "unknown" ? "unknown" : `tool-output:${callKey(origin.call)}`;
}

function reasonKey(reason: TrustReason): string {
  return reason.kind === "trusted-tool" ? `trusted-tool:${callKey(reason.call)}` : reason.kind;
}

function callKey(call: ToolCall): string {
  return JSON.stringify([call.tool, call.call]);
}

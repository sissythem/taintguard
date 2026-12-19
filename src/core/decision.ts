// Decisions on the values that reach sink arguments. A value is allowed only when it is proven
// trusted; otherwise the sink's setting says whether a person may approve it or it is blocked.
// Each decision carries the sink (the rule) and the labelled strings (the provenance), so it can
// be logged as one JSON line or turned into an approval prompt or a block reason.
import type { TrustedLabel, UntrustedLabel } from "./label.ts";
import { isNonEmpty, type NonEmpty } from "./non-empty.ts";
import type { ProvenanceStore } from "./provenance-store.ts";

/** A tool argument the policy guards, and what happens to a value there that is not proven trusted. */
export interface Sink {
  readonly tool: string;
  readonly argument: string;
  readonly whenUnproven: "ask" | "block";
}

/** A sink argument's value as the tool call carries it: untyped JSON. */
export interface SinkArgument {
  readonly sink: Sink;
  readonly value: unknown;
}

/** Object keys and array indexes from the argument down to a string, outermost first. */
export type LeafPath = readonly (string | number)[];

/**
 * A string inside an argument. For an object key, `part` is `key`, and `path` ends with that key,
 * as it would for the value stored under it.
 */
interface Leaf {
  readonly path: LeafPath;
  readonly part: "key" | "value";
  readonly value: string;
}

export interface TrustedLeaf extends Leaf {
  readonly label: TrustedLabel;
}

export interface UnprovenLeaf extends Leaf {
  readonly label: UntrustedLabel;
}

/**
 * The decision on one sink argument. `allow` lists the trusted strings it found; an argument with
 * no strings at all (a number, `true`, an empty list) is allowed with none, because it carries no
 * text that untrusted data could have written. `ask` and `block` list every unproven string, so a
 * person approving the call sees all of them, not only the first.
 */
export type ArgumentDecision =
  | { readonly kind: "allow"; readonly sink: Sink; readonly trusted: readonly TrustedLeaf[] }
  | { readonly kind: "ask"; readonly sink: Sink; readonly unproven: NonEmpty<UnprovenLeaf> }
  | { readonly kind: "block"; readonly sink: Sink; readonly unproven: NonEmpty<UnprovenLeaf> };

/**
 * Decides one sink argument on every string inside it, object keys included: one unproven string
 * decides the argument. Numbers, booleans and `null` are not checked.
 *
 * It throws, rather than deciding, on a value too deeply nested to walk or one that contains
 * itself. Arguments parsed from JSON are finite trees, so a throw means "no decision", and the
 * caller must block the call, never allow it.
 */
export function decideArgument(store: ProvenanceStore, argument: SinkArgument): ArgumentDecision {
  const leaves = stringLeaves(argument.value, []).map((leaf) => ({
    ...leaf,
    label: store.labelOf(leaf.value),
  }));
  const unproven = leaves.filter((leaf): leaf is UnprovenLeaf => leaf.label.kind === "untrusted");
  if (isNonEmpty(unproven)) {
    return { kind: argument.sink.whenUnproven, sink: argument.sink, unproven };
  }
  const trustedLeaves = leaves.filter((leaf): leaf is TrustedLeaf => leaf.label.kind === "trusted");
  return { kind: "allow", sink: argument.sink, trusted: trustedLeaves };
}

/** Lists every string inside a JSON value in document order, each key before its value. */
function stringLeaves(value: unknown, path: LeafPath): Leaf[] {
  if (typeof value === "string") {
    return [{ path, part: "value", value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((child, index) => stringLeaves(child, [...path, index]));
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => [
      { path: [...path, key], part: "key" as const, value: key },
      ...stringLeaves(child, [...path, key]),
    ]);
  }
  return [];
}

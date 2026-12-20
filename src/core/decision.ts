// Decisions on the values that reach sink arguments. A value is allowed only when it is proven
// trusted; otherwise the sink's setting says whether a person may approve it or it is blocked.
// Each decision carries the sink (the rule) and the labelled leaves (the provenance), so it can
// be logged as one JSON line or turned into an approval prompt or a block reason.
import type { TrustedLabel, UntrustedLabel } from "./label.ts";
import { isNonEmpty, type NonEmpty } from "./non-empty.ts";
import type { ProvenanceStore } from "./provenance-store.ts";
import { type Leaf, textLeaves } from "./string-leaves.ts";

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

export interface TrustedLeaf extends Leaf {
  readonly label: TrustedLabel;
}

export interface UnprovenLeaf extends Leaf {
  readonly label: UntrustedLabel;
}

/**
 * The decision on one sink argument. `allow` lists the trusted leaves it found; an argument with no
 * leaves at all (`null`, an empty list or object) is allowed with none, because it carries no text
 * that untrusted data could have written. `ask` and `block` list every unproven leaf, so a person
 * approving the call sees all of them, not only the first.
 */
export type ArgumentDecision =
  | { readonly kind: "allow"; readonly sink: Sink; readonly trusted: readonly TrustedLeaf[] }
  | { readonly kind: "ask"; readonly sink: Sink; readonly unproven: NonEmpty<UnprovenLeaf> }
  | { readonly kind: "block"; readonly sink: Sink; readonly unproven: NonEmpty<UnprovenLeaf> };

/**
 * Decides one sink argument on every leaf inside it: each string, object keys included, and each
 * number or boolean as its JSON text, so `12345` is trusted only when the text `12345` is. One
 * unproven leaf decides the argument. Only `null` is not checked.
 *
 * It throws, rather than deciding, on a value too deeply nested to walk or one that contains
 * itself. Arguments parsed from JSON are finite trees, so a throw means "no decision", and the
 * caller must block the call, never allow it.
 */
export function decideArgument(store: ProvenanceStore, argument: SinkArgument): ArgumentDecision {
  const leaves = textLeaves(argument.value).map((leaf) => ({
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

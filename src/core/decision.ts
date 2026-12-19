// Decisions on the values that reach sink arguments. A value is allowed only when it is proven
// trusted; otherwise the sink's setting says whether a person may approve it or it is blocked.
// Each decision carries the sink (the rule) and the labelled values (the provenance), so it can be
// logged as one JSON line or turned into an approval prompt or a block reason.
import { assertNever } from "./assert-never.ts";
import type { TrustedLabel, UntrustedLabel } from "./label.ts";
import { isNonEmpty, type NonEmpty } from "./non-empty.ts";
import type { ProvenanceStore } from "./provenance-store.ts";

/** A tool argument the policy guards, and what happens to a value there that is not proven trusted. */
export interface Sink {
  readonly tool: string;
  readonly argument: string;
  readonly whenUnproven: "ask" | "block";
}

/** Where a string sits inside an argument: object keys and array indexes, outermost first. */
export type LeafPath = readonly (string | number)[];

export interface TrustedLeaf {
  readonly path: LeafPath;
  readonly value: string;
  readonly label: TrustedLabel;
}

export interface UnprovenLeaf {
  readonly path: LeafPath;
  readonly value: string;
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

export type Outcome = ArgumentDecision["kind"];

/** The decision on a whole call: the strictest of its arguments' decisions, and all of them. */
export interface CallDecision {
  readonly outcome: Outcome;
  readonly arguments: readonly ArgumentDecision[];
}

/** A sink argument's value as the tool call carries it: untyped JSON. */
export interface SinkArgument {
  readonly sink: Sink;
  readonly value: unknown;
}

/**
 * Decides one sink argument. Objects and arrays are decided on each string inside them, and one
 * unproven string decides the whole argument. Numbers, booleans and `null` are not checked.
 */
export function decideArgument(store: ProvenanceStore, argument: SinkArgument): ArgumentDecision {
  const leaves = stringLeaves(argument.value).map(({ path, value }) => ({
    path,
    value,
    label: store.labelOf(value),
  }));
  const unproven = leaves.filter((leaf): leaf is UnprovenLeaf => leaf.label.kind === "untrusted");
  if (!isNonEmpty(unproven)) {
    const trustedLeaves = leaves.filter(
      (leaf): leaf is TrustedLeaf => leaf.label.kind === "trusted",
    );
    return { kind: "allow", sink: argument.sink, trusted: trustedLeaves };
  }
  return { kind: argument.sink.whenUnproven, sink: argument.sink, unproven };
}

/**
 * Decides a call on all its sink arguments. `block` outranks `ask`, which outranks `allow`, so
 * one blocked argument blocks the call. A call with no sink arguments is allowed.
 */
export function decideCall(
  store: ProvenanceStore,
  sinkArguments: readonly SinkArgument[],
): CallDecision {
  const decisions = sinkArguments.map((argument) => decideArgument(store, argument));
  return { outcome: strictestOutcome(decisions), arguments: decisions };
}

function strictestOutcome(decisions: readonly ArgumentDecision[]): Outcome {
  return decisions.reduce<Outcome>(
    (strictest, decision) =>
      strictness(decision.kind) > strictness(strictest) ? decision.kind : strictest,
    "allow",
  );
}

function strictness(outcome: Outcome): number {
  switch (outcome) {
    case "allow":
      return 0;
    case "ask":
      return 1;
    case "block":
      return 2;
    default:
      return assertNever(outcome);
  }
}

interface StringLeaf {
  readonly path: LeafPath;
  readonly value: string;
}

/** A step from a parent value to a child, linked back to the root. */
interface PathStep {
  readonly parent: PathStep | undefined;
  readonly key: string | number;
}

/**
 * Lists every string inside a JSON value, in document order. It walks with its own stack rather
 * than recursion, and builds a path only for each string it finds, so a deeply nested argument
 * can neither overflow the call stack nor make the walk copy every path at every level.
 */
function stringLeaves(root: unknown): StringLeaf[] {
  const leaves: StringLeaf[] = [];
  const pending: { readonly at: PathStep | undefined; readonly value: unknown }[] = [
    { at: undefined, value: root },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { at, value } = next;
    if (typeof value === "string") {
      leaves.push({ path: pathTo(at), value });
    } else if (Array.isArray(value)) {
      // Pushed in reverse, so the stack pops them in order.
      for (let index = value.length - 1; index >= 0; index -= 1) {
        pending.push({ at: { parent: at, key: index }, value: value[index] });
      }
    } else if (typeof value === "object" && value !== null) {
      for (const [key, child] of Object.entries(value).reverse()) {
        pending.push({ at: { parent: at, key }, value: child });
      }
    }
  }
  return leaves;
}

function pathTo(step: PathStep | undefined): LeafPath {
  const path: (string | number)[] = [];
  for (let current = step; current !== undefined; current = current.parent) {
    path.push(current.key);
  }
  return path.reverse();
}

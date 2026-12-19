// Decisions on whole tool calls. A call is decided on everything that could carry unproven text
// to a sink: each sink argument, any argument the tool does not declare, and whether the tool is
// one the proxy checked at all. The strictest finding decides the call.
import { type ArgumentDecision, decideArgument, type Sink } from "./decision.ts";
import type { ProvenanceStore } from "./provenance-store.ts";

/** What the policy and the upstream's tool list say about one tool's arguments. */
export interface ToolGuard {
  readonly tool: string;
  /** The tool's sink arguments; empty when the policy names none on it. */
  readonly sinks: readonly Sink[];
  /** The argument names the tool's input schema declares in its `properties`. */
  readonly declaredArguments: ReadonlySet<string>;
}

/**
 * One thing found in a call. `argument` carries the decision on a sink argument. The others always
 * block: an argument the tool does not declare could reach the sink under another name (`To`
 * beside `to`), an argument that could not be walked has no decision, and a tool that was not in
 * the list checked at start-up has no policy applied to it.
 */
export type CallFinding =
  | { readonly kind: "argument"; readonly decision: ArgumentDecision }
  | { readonly kind: "undeclared-argument"; readonly argument: string }
  | { readonly kind: "undecidable-argument"; readonly sink: Sink; readonly problem: string }
  | { readonly kind: "unlisted-tool"; readonly tool: string };

export type CallDecisionKind = "allow" | "ask" | "block";

/** The decision on a call, and every finding behind it. */
export interface CallDecision {
  readonly kind: CallDecisionKind;
  readonly findings: readonly CallFinding[];
}

/** Call arguments as they arrive: an untyped JSON object. */
export type CallArguments = Readonly<Record<string, unknown>>;

/**
 * Decides a call to a tool the proxy checked at start-up. A tool with no sinks is allowed whatever
 * it carries. A call to a tool with a sink is decided on each sink argument it carries, and is
 * blocked if it carries an argument the tool does not declare. A sink argument the call leaves out
 * reaches no sink, so it is not decided.
 */
export function decideCall(
  store: ProvenanceStore,
  guard: ToolGuard,
  callArguments: CallArguments,
): CallDecision {
  if (guard.sinks.length === 0) {
    return { kind: "allow", findings: [] };
  }
  const findings = Object.entries(callArguments).flatMap(([name, value]) =>
    findingsForArgument(store, guard, name, value),
  );
  return { kind: strictest(findings), findings };
}

/** Blocks a call to a tool that was not in the list checked at start-up. */
export function decideUnlistedToolCall(tool: string): CallDecision {
  return { kind: "block", findings: [{ kind: "unlisted-tool", tool }] };
}

function findingsForArgument(
  store: ProvenanceStore,
  guard: ToolGuard,
  name: string,
  value: unknown,
): CallFinding[] {
  if (!guard.declaredArguments.has(name)) {
    return [{ kind: "undeclared-argument", argument: name }];
  }
  const sink = guard.sinks.find((candidate) => candidate.argument === name);
  if (sink === undefined) {
    return [];
  }
  return [decideSinkArgument(store, sink, value)];
}

/**
 * `decideArgument` throws on a value it cannot walk. That is a finding of its own, which blocks:
 * an argument nobody could check must never pass as one that was checked.
 */
function decideSinkArgument(store: ProvenanceStore, sink: Sink, value: unknown): CallFinding {
  try {
    return { kind: "argument", decision: decideArgument(store, { sink, value }) };
  } catch (error) {
    return { kind: "undecidable-argument", sink, problem: describeError(error) };
  }
}

/** Ranks the kinds from least to most strict. */
const strictness: readonly CallDecisionKind[] = ["allow", "ask", "block"];

/** The strictest kind among the findings: `block`, then `ask`, then `allow`. */
function strictest(findings: readonly CallFinding[]): CallDecisionKind {
  return findings
    .map(kindOf)
    .reduce(
      (strictestSoFar, kind) =>
        strictness.indexOf(kind) > strictness.indexOf(strictestSoFar) ? kind : strictestSoFar,
      "allow",
    );
}

function kindOf(finding: CallFinding): CallDecisionKind {
  return finding.kind === "argument" ? finding.decision.kind : "block";
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

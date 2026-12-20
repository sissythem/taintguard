// Explains a call decision in sentences the model can read and relay to the person: which
// argument, which value, and where that value came from when the store can say.
import type { CallDecision, CallFinding } from "./call-decision.ts";
import type { UnprovenLeaf } from "./decision.ts";
import type { ToolCall, UntrustedOrigin } from "./label.ts";
import { showText } from "./shown-text.ts";
import type { LeafPath } from "./string-leaves.ts";

/**
 * The longest value a block reason quotes in full. A longer one is cut, because the model already
 * holds the whole value it sent, and the log keeps it in full.
 */
const quotedValueLimit = 80;

/** Writes a value, a key or a name as the reader should see it. */
type Quote = (value: string) => string;

/**
 * How sentences are worded for one reader. The model gets block reasons that name each call by
 * its number, as the log does, and cut long values. A person being asked gets every value whole
 * and plain words about where it came from.
 */
interface Wording {
  readonly quote: Quote;
  readonly unproven: (where: string, value: string, leaf: UnprovenLeaf) => string;
}

const forModel: Wording = {
  quote: quoteCut,
  unproven: (where, value, leaf) => {
    const origins = leaf.label.origins.map(describeOriginForModel).join(" and ");
    return `${where} holds ${value}, which is not proven trusted; ${origins}`;
  },
};

const forPerson: Wording = {
  quote: showText,
  unproven: (where, value, leaf) => `${where} holds ${value}; ${describeOriginsForPerson(leaf)}`,
};

/**
 * One sentence for each finding that stops the call: every unproven string, every undeclared or
 * unchecked argument, or the unlisted tool. An allowed finding needs no explanation. A long value
 * is cut short, for a block reason the model reads.
 */
export function explainFindings(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => explainFinding(finding, forModel));
}

/**
 * The same findings for an approval prompt: every value quoted whole, because a person must see
 * all of a value before approving it, and where it came from in plain words, with no call numbers.
 */
export function explainFindingsToPerson(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => explainFinding(finding, forPerson));
}

function explainFinding(finding: CallFinding, wording: Wording): string[] {
  const { quote } = wording;
  switch (finding.kind) {
    case "argument":
      return finding.decision.kind === "allow"
        ? []
        : finding.decision.unproven.map((leaf) =>
            explainUnproven(finding.decision.sink.argument, leaf, wording),
          );
    case "undeclared-argument":
      return [
        `the argument ${quote(finding.argument)} is not in the tool's input schema, so taintguard cannot check it`,
      ];
    case "undecidable-argument":
      return [
        `the argument ${quote(finding.sink.argument)} could not be checked (${finding.problem})`,
      ];
    case "unlisted-tool":
      return [
        `the tool ${quote(finding.tool)} was not in the upstream server's tool list when taintguard started, so no policy covers it`,
      ];
  }
}

function explainUnproven(argument: string, leaf: UnprovenLeaf, wording: Wording): string {
  const where = describeLeaf(argument, leaf, wording.quote);
  return wording.unproven(where, describeValue(leaf, wording.quote), leaf);
}

/** A string is quoted; a number or boolean is named, so `12345` is not read as `"12345"`. */
function describeValue(leaf: UnprovenLeaf, quote: Quote): string {
  return leaf.scalar === undefined ? quote(leaf.value) : `the ${leaf.scalar} ${leaf.value}`;
}

function describeLeaf(argument: string, leaf: UnprovenLeaf, quote: Quote): string {
  const path = formatPath(leaf.path);
  if (path === "") {
    return `the argument ${quote(argument)}`;
  }
  const part = leaf.part === "key" ? "a key" : "the value";
  return `${part} at ${quote(`${argument}${path}`)}`;
}

function describeOriginForModel(origin: UntrustedOrigin): string {
  return origin.kind === "unknown"
    ? "no declaration or recorded tool output explains it"
    : `it appeared in the output of ${describeCall(origin.call)}`;
}

function describeCall(call: ToolCall): string {
  return `${quoteCut(call.tool)} (call ${call.call})`;
}

/** Each tool whose output held the value, once, or that taintguard cannot tell. */
function describeOriginsForPerson(leaf: UnprovenLeaf): string {
  const tools = new Set<string>();
  for (const origin of leaf.label.origins) {
    if (origin.kind !== "unknown") {
      tools.add(origin.call.tool);
    }
  }
  if (tools.size === 0) {
    return "taintguard cannot tell where it came from";
  }
  const outputs = [...tools].map((tool) => `the output of ${showText(tool)}`);
  return `it came from ${outputs.join(" and ")}`;
}

/** Writes a path as code would: `[0].address`. */
function formatPath(path: LeafPath): string {
  return path.map((key) => (typeof key === "number" ? `[${key}]` : `.${key}`)).join("");
}

/**
 * Quotes a value with `showText`, so a newline or an invisible character in it stays visible. A
 * value cut short says so outside the quotes, so the cut is not mistaken for part of the value.
 */
function quoteCut(value: string): string {
  if (value.length <= quotedValueLimit) {
    return showText(value);
  }
  return `${showText(value.slice(0, quotedValueLimit))} (cut short)`;
}

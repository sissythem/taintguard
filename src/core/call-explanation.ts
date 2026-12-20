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
 * One sentence for each finding that stops the call: every unproven string, every undeclared or
 * unchecked argument, or the unlisted tool. An allowed finding needs no explanation. A long value
 * is cut short, for a block reason the model reads.
 */
export function explainFindings(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => explainFinding(finding, quoteCut));
}

/**
 * The same sentences with every value quoted whole, for an approval prompt: a person must see all
 * of a value before approving it.
 */
export function explainFindingsInFull(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => explainFinding(finding, showText));
}

function explainFinding(finding: CallFinding, quote: Quote): string[] {
  switch (finding.kind) {
    case "argument":
      return finding.decision.kind === "allow"
        ? []
        : finding.decision.unproven.map((leaf) =>
            explainUnproven(finding.decision.sink.argument, leaf, quote),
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

function explainUnproven(argument: string, leaf: UnprovenLeaf, quote: Quote): string {
  const where = describeLeaf(argument, leaf, quote);
  const origins = leaf.label.origins.map((origin) => describeOrigin(origin, quote)).join(" and ");
  return `${where} holds ${describeValue(leaf, quote)}, which is not proven trusted; ${origins}`;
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

function describeOrigin(origin: UntrustedOrigin, quote: Quote): string {
  return origin.kind === "unknown"
    ? "no declaration or recorded tool output explains it"
    : `it appeared in the output of ${describeCall(origin.call, quote)}`;
}

function describeCall(call: ToolCall, quote: Quote): string {
  return `${quote(call.tool)} (call ${call.call})`;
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

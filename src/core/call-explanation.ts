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

/** The findings that are not about a sink argument's values. */
type OtherFinding = Exclude<CallFinding, { readonly kind: "argument" }>;

/**
 * One sentence for each finding that stops the call: every unproven string, every undeclared or
 * unchecked argument, or the unlisted tool. An allowed finding needs no explanation. The model
 * gets each call named by its number, as the log does, and a long value cut short.
 */
export function explainFindings(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => {
    if (finding.kind !== "argument") {
      return [explainOtherFinding(finding, quoteCut)];
    }
    if (finding.decision.kind === "allow") {
      return [];
    }
    const { argument } = finding.decision.sink;
    return finding.decision.unproven.map((leaf) => explainUnprovenToModel(argument, leaf));
  });
}

/**
 * The same findings laid out for an approval prompt, as lines. Every value is quoted whole,
 * because a person must see all of a value before approving it, and starts its own line, with
 * where it sits and where it came from on the next. A host that cuts long lines at the edge of
 * its window then cuts the explanation, not the value. Where a value came from is in plain words,
 * with no call numbers.
 */
export function explainFindingsToPerson(decision: CallDecision): string[] {
  return decision.findings.flatMap((finding) => {
    if (finding.kind !== "argument") {
      return [`- ${capitalise(explainOtherFinding(finding, showText))}.`];
    }
    if (finding.decision.kind === "allow") {
      return [];
    }
    const { argument } = finding.decision.sink;
    return finding.decision.unproven.flatMap((leaf) => [
      `- ${valueForPerson(leaf)}`,
      `  ${placeForPerson(argument, leaf)}; ${describeOriginsForPerson(leaf)}.`,
    ]);
  });
}

function explainOtherFinding(finding: OtherFinding, quote: Quote): string {
  switch (finding.kind) {
    case "undeclared-argument":
      return `the argument ${quote(finding.argument)} is not in the tool's input schema, so taintguard cannot check it`;
    case "undecidable-argument":
      return `the argument ${quote(finding.sink.argument)} could not be checked (${finding.problem})`;
    case "unlisted-tool":
      return `the tool ${quote(finding.tool)} was not in the upstream server's tool list when taintguard started, so no policy covers it`;
  }
}

function explainUnprovenToModel(argument: string, leaf: UnprovenLeaf): string {
  const where = describeLeaf(argument, leaf, quoteCut);
  const origins = leaf.label.origins.map(describeOriginForModel).join(" and ");
  return `${where} holds ${describeValue(leaf, quoteCut)}, which is not proven trusted; ${origins}`;
}

/** A string is quoted; a number or boolean is written as it is, and named on the next line. */
function valueForPerson(leaf: UnprovenLeaf): string {
  return leaf.scalar === undefined ? showText(leaf.value) : leaf.value;
}

/** Where a value sits in the call, for the line after it, such as `is in the argument "to"`. */
function placeForPerson(argument: string, leaf: UnprovenLeaf): string {
  const path = formatPath(leaf.path);
  if (path === "") {
    const scalar = leaf.scalar === undefined ? "" : ` a ${leaf.scalar}`;
    return `is${scalar} in the argument ${showText(argument)}`;
  }
  return `is ${nestedLeafNoun(leaf)} at ${showText(`${argument}${path}`)}`;
}

function nestedLeafNoun(leaf: UnprovenLeaf): string {
  if (leaf.part === "key") {
    return "a key";
  }
  return leaf.scalar === undefined ? "the value" : `a ${leaf.scalar}`;
}

function capitalise(sentence: string): string {
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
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

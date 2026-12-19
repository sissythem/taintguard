// The texts a value carries, as a model could copy them: each string, each number written as its
// text, and the texts inside any string that is itself JSON. A trusted tool's output and the
// arguments of the call that produced it are both split this way, so the echo guard compares like
// with like: an argument `"[\"x@example.org\"]"` carries `x@example.org` as surely as the output
// that parses it does.
import { type Leaf, textLeaves } from "./string-leaves.ts";

/**
 * How many times a string may hold JSON inside JSON before the value is too deep to split. Real
 * outputs nest once or twice; beyond this, splitting throws and the caller trusts nothing.
 */
export const embeddedJsonDepthLimit = 8;

/** Whether object keys count as texts. Keys name fields; they are what a call sent, not answers. */
export type TextParts = "keys-and-values" | "values";

/**
 * Every text inside a value, in document order: each string, number and boolean leaf, then the
 * texts of any string leaf that parses as JSON, recursively. It throws when the value is too deep
 * to walk or holds JSON nested past `embeddedJsonDepthLimit`; the caller must trust nothing then.
 */
export function valueTexts(value: unknown, parts: TextParts): string[] {
  return textsAt(value, parts, 0);
}

function textsAt(value: unknown, parts: TextParts, depth: number): string[] {
  return textLeaves(value)
    .filter((leaf) => parts === "keys-and-values" || leaf.part === "value")
    .flatMap((leaf) => [leaf.value, ...embeddedTexts(leaf, parts, depth)]);
}

function embeddedTexts(leaf: Leaf, parts: TextParts, depth: number): string[] {
  if (leaf.scalar !== undefined) {
    return [];
  }
  const parsed = parseJson(leaf.value);
  if (parsed.kind === "not-json") {
    return [];
  }
  if (depth >= embeddedJsonDepthLimit) {
    throw new Error(
      `the value holds JSON inside JSON more than ${embeddedJsonDepthLimit} levels deep`,
    );
  }
  return textsAt(parsed.value, parts, depth + 1);
}

type ParsedJson =
  { readonly kind: "json"; readonly value: unknown } | { readonly kind: "not-json" };

function parseJson(text: string): ParsedJson {
  try {
    return { kind: "json", value: JSON.parse(text) };
  } catch {
    return { kind: "not-json" };
  }
}

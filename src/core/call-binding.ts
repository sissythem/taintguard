// An approval covers one exact call. The binding is the call written in one canonical form, so two
// calls that carry the same tool and the same arguments bind the same, however their keys were
// ordered, and any other change (another tool, a changed value, an extra argument) binds
// differently.
import type { CallArguments } from "./call-decision.ts";

/**
 * How deeply nested a call's arguments may be for an approval to bind to them. A person cannot
 * review a structure this deep, and the limit keeps the walk from running out of stack.
 */
export const bindingDepthLimit = 100;

/** A call's canonical form, or why it has none, in which case it cannot be approved. */
export type CallBinding =
  | { readonly kind: "bound"; readonly key: string }
  | { readonly kind: "unbindable"; readonly problem: string };

/**
 * Writes a call as one canonical text: the tool name and the arguments as JSON, with object keys
 * sorted at every level and numbers as JavaScript parsed them, so `1.0` and `1` are the same.
 */
export function bindCall(tool: string, callArguments: CallArguments): CallBinding {
  try {
    return { kind: "bound", key: canonicalJson([tool, callArguments], 0) };
  } catch (error) {
    if (error instanceof UnbindableValueError) {
      return { kind: "unbindable", problem: error.message };
    }
    throw error;
  }
}

class UnbindableValueError extends Error {
  constructor(problem: string) {
    super(problem);
    this.name = "UnbindableValueError";
  }
}

function canonicalJson(value: unknown, depth: number): string {
  if (depth > bindingDepthLimit) {
    throw new UnbindableValueError(
      `the arguments are nested more than ${bindingDepthLimit} levels deep`,
    );
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item, depth + 1)).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return canonicalObject(value, depth);
  }
  // A number JSON could not have carried (`NaN`, `Infinity`) would write as `null` and bind the
  // same as one; parsed JSON never holds one, so it is refused rather than written.
  if (typeof value === "number" && Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean" || value === null) {
    return JSON.stringify(value);
  }
  throw new UnbindableValueError(`the arguments hold a value JSON cannot carry (${typeof value})`);
}

// Keys are compared as UTF-16 code units, the same order on every run and every machine.
function canonicalObject(value: object, depth: number): string {
  const members = Object.entries(value)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child, depth + 1)}`);
  return `{${members.join(",")}}`;
}

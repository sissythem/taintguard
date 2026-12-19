// The matcher explains a value that is not proven trusted by finding the untrusted outputs it
// appears in. It never decides anything: a value it cannot trace is still untrusted.
//
// Matching is loose on purpose. A model that copies an address from an email may change its case,
// widen its letters or slip in invisible characters, and the log should still name the email.
// Trust is the opposite: it needs exact equality, because a variant is a different string at the
// sink.
import type { ToolCall } from "./label.ts";

/** Text a tool returned that the policy marks as untrusted. */
export interface UntrustedOutput {
  readonly call: ToolCall;
  readonly text: string;
}

/**
 * Characters that render as nothing, such as the zero-width space and the soft hyphen. They are
 * removed so they cannot hide a copied value from the search.
 */
const invisibleCharacters = /\p{Default_Ignorable_Code_Point}/gu;

/** Returns the calls whose output contains the value, oldest first. */
export function traceToOutputs(value: string, outputs: readonly UntrustedOutput[]): ToolCall[] {
  const needle = normalise(value);
  if (needle === "") {
    // An empty string is inside every output, which would explain nothing.
    return [];
  }
  return outputs
    .filter((output) => normalise(output.text).includes(needle))
    .map((output) => output.call);
}

/**
 * Folds the forms a copied value can take into one. NFKC turns compatibility forms such as
 * fullwidth letters into plain ones, and lower case removes case differences.
 */
function normalise(text: string): string {
  return text.replace(invisibleCharacters, "").normalize("NFKC").toLowerCase();
}

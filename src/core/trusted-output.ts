// Chooses which strings from a trusted tool's output become trusted values. Trust is an exact
// match on a whole value, so the output is offered as separate strings; this decides which of them
// may be trusted.
import { isBlank } from "./blank.ts";
import { stringLeaves } from "./string-leaves.ts";

/**
 * The strings of a trusted tool's output that may be trusted, and those skipped because the call's
 * own arguments held them. `unchecked` means the arguments could not be walked, so nothing from the
 * output is trusted.
 */
export type TrustedOutputSelection =
  | {
      readonly kind: "selected";
      readonly trusted: readonly string[];
      readonly echoes: readonly string[];
    }
  | { readonly kind: "unchecked"; readonly problem: string };

/**
 * Selects the strings to trust from a trusted tool's output. A string equal to any string in the
 * same call's arguments, keys included, is an echo: the tool may only be repeating what it was
 * sent, and trusting it would turn an unproven value into a trusted one. Blank strings are never
 * trusted. Each string is listed once.
 */
export function selectTrustedStrings(
  outputStrings: readonly string[],
  callArguments: unknown,
): TrustedOutputSelection {
  let sent: ReadonlySet<string>;
  try {
    sent = new Set(stringLeaves(callArguments).map((leaf) => leaf.value));
  } catch (error) {
    return { kind: "unchecked", problem: error instanceof Error ? error.message : String(error) };
  }
  const candidates = [...new Set(outputStrings)].filter((value) => !isBlank(value));
  return {
    kind: "selected",
    trusted: candidates.filter((value) => !sent.has(value)),
    echoes: candidates.filter((value) => sent.has(value)),
  };
}

// Chooses which strings from a trusted tool's output become trusted values. Trust is an exact
// match on a whole value, so the output is offered as separate strings; this decides which of them
// may be trusted.
import { isBlank } from "./blank.ts";
import { describeError } from "./error-text.ts";
import { valueTexts } from "./value-texts.ts";

/**
 * The strings of a trusted tool's output that may be trusted, and those skipped because the call's
 * own arguments held them. `unchecked` means the arguments could not be split, so nothing from the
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
 * Selects the strings to trust from a trusted tool's output. The call's arguments are split into
 * texts the same way the output is (`valueTexts`, keys included), and a candidate that appears
 * inside any of them is an echo: the tool may only be repeating what it was sent, and trusting it
 * would turn an unproven value into a trusted one. Matching inside a text, not only whole texts,
 * errs towards trusting less: a short answer that happens to sit inside a long argument is not
 * trusted. Blank strings are never trusted. Each string is listed once.
 *
 * The guard only sees exact repeats. A tool that changes its input before returning it (its case,
 * an added prefix) is not caught, which is why `trustedTools` must list only tools whose output
 * the person controls.
 */
export function selectTrustedStrings(
  outputStrings: readonly string[],
  callArguments: unknown,
): TrustedOutputSelection {
  let sent: readonly string[];
  try {
    sent = valueTexts(callArguments, "keys-and-values");
  } catch (error) {
    return { kind: "unchecked", problem: describeError(error) };
  }
  const candidates = [...new Set(outputStrings)].filter((value) => !isBlank(value));
  const isEcho = (value: string): boolean => sent.some((text) => text.includes(value));
  return {
    kind: "selected",
    trusted: candidates.filter((value) => !isEcho(value)),
    echoes: candidates.filter(isEcho),
  };
}

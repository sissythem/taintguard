// The words a person reads before approving a call. They name the tool, each argument that holds
// an unproven value, the value itself and where it came from, and say that the call's other
// arguments are not shown: a short, specific prompt is the one a person reads rather than clicks
// through, and it must not suggest it shows the whole call.
import type { CallDecision } from "./call-decision.ts";
import { explainFindingsToPerson } from "./call-explanation.ts";
import { showText } from "./shown-text.ts";

/**
 * The longest prompt shown, in UTF-16 code units. Values are never cut, because a person must not
 * approve a value they could not see, so a call whose prompt would be longer cannot be asked about
 * and is blocked.
 */
export const approvalPromptLimit = 2000;

/** The prompt for a call, or how long it would have been when it is too long to show. */
type ApprovalPrompt =
  | { readonly kind: "shown"; readonly message: string }
  | { readonly kind: "too-long"; readonly characters: number };

/** Writes the prompt for a call the core decided to `ask` about. */
export function approvalPrompt(tool: string, decision: CallDecision): ApprovalPrompt {
  const message = [
    `taintguard: a call to ${showText(tool)} needs your approval.`,
    ...explainFindingsToPerson(decision).map((sentence) => `- ${capitalise(sentence)}.`),
    "Approve only if you meant this call to be made with these values. Its other arguments are not shown. It covers this one call.",
  ].join("\n");
  if (message.length > approvalPromptLimit) {
    return { kind: "too-long", characters: message.length };
  }
  return { kind: "shown", message };
}

function capitalise(sentence: string): string {
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
}

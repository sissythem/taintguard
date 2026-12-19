// The matcher explains a value that is not proven trusted by finding the untrusted outputs it
// appears in. It never decides anything: a value it cannot trace is still untrusted. It matches
// loosely, so a value the model rewrote is still traced to its source; `design/decisions.md`
// ("trust is exact; explanation is loose") gives the rules and why.
import type { ToolCall } from "./label.ts";

/** An untrusted output prepared for searching once, when it is recorded, not on every lookup. */
export interface SearchableOutput {
  readonly call: ToolCall;
  readonly searchText: string;
}

const invisibleCharacters = /\p{Default_Ignorable_Code_Point}/gu;

export function toSearchable(call: ToolCall, text: string): SearchableOutput {
  return { call, searchText: normalise(text) };
}

/** Returns the calls whose output contains the value, oldest first. */
export function traceToOutputs(value: string, outputs: readonly SearchableOutput[]): ToolCall[] {
  const needle = normalise(value);
  if (needle === "") {
    // An empty string is inside every output, which would explain nothing.
    return [];
  }
  return outputs
    .filter((output) => output.searchText.includes(needle))
    .map((output) => output.call);
}

// The order of the steps matters; the decisions entry named above says why.
function normalise(text: string): string {
  return text.replace(invisibleCharacters, "").normalize("NFKC").toLowerCase();
}

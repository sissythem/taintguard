// Reads the text out of a tool result, in the two ways the interceptor needs it. A source's text
// is recorded only to explain blocks, so it takes everything the model could read. A trusted
// tool's strings become trusted values, which must match a whole value exactly, so it takes each
// whole string and nothing loosely joined.
import type { CallToolResult, ContentBlock } from "@modelcontextprotocol/client";
import { type TextParts, valueTexts } from "../core/value-texts.ts";

/**
 * All the text of a source's result, one part per line: each text block, the text of each
 * embedded text resource, the URI, name, title and description of each resource link, and every
 * string in the structured content, keys included. Images, audio and binary resources hold no text
 * the matcher could search. An error result is included, because the model reads it too.
 *
 * Joining the parts can make a value that spans two of them match, which only explains a block
 * with one more source; it never makes a value trusted.
 */
export function untrustedTextOf(result: CallToolResult): string {
  const parts = [
    ...result.content.flatMap(readableText),
    ...structuredStrings(result.structuredContent, "keys-and-values"),
  ];
  return parts.join("\n");
}

/**
 * The strings of a trusted tool's result that may become trusted values: each text block and each
 * embedded text resource as a whole, the values inside any of them that is JSON, and the values of
 * the structured content. Numbers count, as their JSON text, so a trusted account number can reach
 * a sink as a number or a string; booleans count too. Strings that are themselves JSON are split
 * again, the same way `selectTrustedStrings` splits the call's arguments. An error result yields
 * none, because an error message often repeats what the call sent and is not the tool's answer.
 *
 * Keys are left out: they name fields, and trusting them would trust words the person never meant
 * as values. Resource link fields are left out: they point at content rather than being it.
 */
export function trustedCandidatesOf(result: CallToolResult): string[] {
  if (result.isError === true) {
    return [];
  }
  return [
    ...result.content.flatMap(wholeText).flatMap((text) => structuredStrings(text, "values")),
    ...structuredStrings(result.structuredContent, "values"),
  ];
}

function readableText(block: ContentBlock): string[] {
  switch (block.type) {
    case "text":
      return [block.text];
    case "resource":
      return "text" in block.resource ? [block.resource.text] : [];
    case "resource_link":
      return [block.uri, block.name, block.title, block.description].filter(
        (text): text is string => text !== undefined,
      );
    default:
      return [];
  }
}

function wholeText(block: ContentBlock): string[] {
  if (block.type === "text") {
    return [block.text];
  }
  if (block.type === "resource" && "text" in block.resource) {
    return [block.resource.text];
  }
  return [];
}

/**
 * The texts inside a JSON value (`valueTexts`). Content too deep to split yields none: for a source
 * that only loses an explanation, and for a trusted tool it trusts less, which is the safe side.
 */
function structuredStrings(value: unknown, parts: TextParts): string[] {
  try {
    return valueTexts(value, parts);
  } catch {
    return [];
  }
}

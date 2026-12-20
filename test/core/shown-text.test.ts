import { describe, expect, it } from "vitest";
import { showText } from "../../src/core/shown-text.ts";

describe("showText", () => {
  it("quotes plain text as JSON", () => {
    expect(showText('friend@example.org "work"')).toBe('"friend@example.org \\"work\\""');
  });

  it.each([
    { character: "a zero-width space", value: "friend\u200B@example.org", shown: "\\u{200b}" },
    {
      character: "a right-to-left override",
      value: "gro.elpmaxe\u202E@dneirf",
      shown: "\\u{202e}",
    },
    { character: "a right-to-left isolate", value: "friend\u2067@example.org", shown: "\\u{2067}" },
    { character: "a no-break space", value: "friend\u00A0@example.org", shown: "\\u{a0}" },
    { character: "a soft hyphen", value: "fri\u00ADend@example.org", shown: "\\u{ad}" },
    { character: "a C1 control", value: "friend\u0085@example.org", shown: "\\u{85}" },
    { character: "a line separator", value: "friend\u2028@example.org", shown: "\\u{2028}" },
    { character: "a tag character", value: "friend\u{E0041}@example.org", shown: "\\u{e0041}" },
    { character: "a private-use character", value: "friend\uE000@example.org", shown: "\\u{e000}" },
    { character: "an unassigned code point", value: "friend\u0378@example.org", shown: "\\u{378}" },
    { character: "a lone surrogate", value: "friend\uD800@example.org", shown: "\\ud800" },
  ])("escapes $character, so it cannot hide in the quoted value", ({ value, shown }) => {
    expect(showText(value)).toContain(shown);
  });

  it("keeps a newline escaped as JSON does", () => {
    expect(showText("line one\nline two")).toBe('"line one\\nline two"');
  });

  it("keeps letters of other scripts as they are", () => {
    expect(showText("Zoë Ωmega 東京")).toBe('"Zoë Ωmega 東京"');
  });

  it("does not show a value that holds an escape the same as one that holds the character", () => {
    expect(showText("\\u{200b}")).not.toBe(showText("\u200B"));
  });

  it.each([
    { kind: "a look-alike letter", value: "\u0430ttacker@example.com" },
    { kind: "a combining accent", value: "cafe\u0301@example.com" },
    { kind: "a braille blank", value: "friend\u2800@example.org" },
    { kind: "an object replacement character", value: "friend\uFFFC@example.org" },
  ])("shows $kind as it is, a known limit of escaping", ({ value }) => {
    expect(showText(value)).toBe(JSON.stringify(value));
  });
});

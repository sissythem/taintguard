// Text shown to a person or a model must not look like other text. A value can hold characters
// that draw nothing (a zero-width space), that reorder what follows (a right-to-left override), or
// that look like a plain space, so two different values could read the same. Each such character
// is written as an escape instead.

/**
 * Characters written as escapes: controls (C0, DEL and C1), format characters (bidirectional
 * controls, zero-width characters), line and paragraph separators, private-use, unassigned and
 * lone surrogate code points, every default-ignorable code point, and any space other than U+0020.
 */
const unclearCharacter =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}]|[^\S ]/gu;

/**
 * Quotes a value so a reader sees every character it holds: as JSON, with each character that
 * could hide or disguise text also escaped, as `\u{200b}`. Two different values never quote the
 * same.
 */
export function showText(value: string): string {
  return JSON.stringify(value).replace(unclearCharacter, escapeCodePoint);
}

function escapeCodePoint(character: string): string {
  const codePoint = character.codePointAt(0) ?? 0;
  return `\\u{${codePoint.toString(16)}}`;
}

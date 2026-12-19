// Blank counts spaces and invisible characters such as the zero-width space, which `trim` keeps.
const blankCharacters = /[\s\p{Default_Ignorable_Code_Point}]/gu;

/**
 * Whether a string holds nothing a person would see. A blank value is never trusted: trusted at a
 * sink, it would let an empty or invisible argument through.
 */
export function isBlank(value: string): boolean {
  return value.replace(blankCharacters, "") === "";
}

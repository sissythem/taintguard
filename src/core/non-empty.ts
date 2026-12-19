/**
 * A list with at least one item. Labels and decisions use it where an empty list would read as
 * "nothing to report" when it really means a case nobody handled.
 */
export type NonEmpty<T> = readonly [T, ...T[]];

export function isNonEmpty<T>(items: readonly T[]): items is NonEmpty<T> {
  return items.length > 0;
}

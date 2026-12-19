/**
 * A list with at least one item. An `ask` or `block` decision uses it for its unproven strings, so
 * the type itself says there is always one to show.
 */
export type NonEmpty<T> = readonly [T, ...T[]];

export function isNonEmpty<T>(items: readonly T[]): items is NonEmpty<T> {
  return items.length > 0;
}

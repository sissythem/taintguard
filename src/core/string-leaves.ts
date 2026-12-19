// The strings inside a JSON value, object keys included. A sink argument is decided on each of
// them, and a trusted tool's output is compared with those of the call's own arguments, because
// any string, key or value, can carry an address, a URL or an instruction.

/** Object keys and array indexes from the value down to a string, outermost first. */
export type LeafPath = readonly (string | number)[];

/**
 * A string inside a value. For an object key, `part` is `key`, and `path` ends with that key, as it
 * would for the value stored under it.
 */
export interface Leaf {
  readonly path: LeafPath;
  readonly part: "key" | "value";
  readonly value: string;
}

/**
 * Lists every string inside a JSON value in document order, each key before its value. Numbers,
 * booleans and `null` hold no strings.
 *
 * Values parsed from JSON are finite trees. One too deeply nested to walk, or one that contains
 * itself, makes it throw; callers must treat that as "no answer", never as "no strings".
 */
export function stringLeaves(value: unknown, path: LeafPath = []): Leaf[] {
  if (typeof value === "string") {
    return [{ path, part: "value", value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((child, index) => stringLeaves(child, [...path, index]));
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => [
      { path: [...path, key], part: "key" as const, value: key },
      ...stringLeaves(child, [...path, key]),
    ]);
  }
  return [];
}

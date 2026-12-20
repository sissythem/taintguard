// The strings inside a JSON value, object keys included. A sink argument is decided on each of
// them, and a trusted tool's output is compared with those of the call's own arguments, because
// any string, key or value, can carry an address, a URL or an instruction.

/** Object keys and array indexes from the value down to a leaf, outermost first. */
export type LeafPath = readonly (string | number)[];

/**
 * A string inside a value, or a number or boolean written as its JSON text. For an object key,
 * `part` is `key`, and `path` ends with that key, as it would for the value stored under it.
 * `scalar` is set only for a number or a boolean, so a log reader can tell `12345` from `"12345"`.
 */
export interface Leaf {
  readonly path: LeafPath;
  readonly part: "key" | "value";
  readonly value: string;
  readonly scalar?: "number" | "boolean";
}

/**
 * Lists every string inside a JSON value in document order, each key before its value. Numbers,
 * booleans and `null` hold no strings.
 *
 * Values parsed from JSON are finite trees. One too deeply nested to walk, or one that contains
 * itself, makes it throw; callers must treat that as "no answer", never as "no strings".
 */
export function stringLeaves(value: unknown): Leaf[] {
  return leavesOf(value, [], "strings");
}

/**
 * Lists every string, number and boolean inside a JSON value, the way `stringLeaves` does, with
 * each number or boolean as its JSON text (`12345`, `true`). A number can carry an account or a
 * phone number as well as a string can, so a sink decides on it too. Only `null` holds nothing.
 * It throws as `stringLeaves` does.
 */
export function textLeaves(value: unknown): Leaf[] {
  return leavesOf(value, [], "strings-and-scalars");
}

type LeafKinds = "strings" | "strings-and-scalars";

function leavesOf(value: unknown, path: LeafPath, kinds: LeafKinds): Leaf[] {
  if (typeof value === "string") {
    return [{ path, part: "value", value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((child, index) => leavesOf(child, [...path, index], kinds));
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => [
      { path: [...path, key], part: "key" as const, value: key },
      ...leavesOf(child, [...path, key], kinds),
    ]);
  }
  if (kinds === "strings-and-scalars" && typeof value === "number") {
    return [{ path, part: "value", value: String(value), scalar: "number" }];
  }
  if (kinds === "strings-and-scalars" && typeof value === "boolean") {
    return [{ path, part: "value", value: String(value), scalar: "boolean" }];
  }
  return [];
}

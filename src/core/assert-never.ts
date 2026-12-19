/** Makes a `switch` over a union fail to compile when a new variant is added and not handled. */
export function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${JSON.stringify(value)}`);
}

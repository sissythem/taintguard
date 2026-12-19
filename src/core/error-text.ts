/** The message of a thrown value, for a log line or a block reason. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

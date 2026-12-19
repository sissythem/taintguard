import { PolicyError } from "../../src/policy/policy-error.ts";

/**
 * Runs a load or check that should refuse a policy, and returns the problems as a person reads
 * them, one line each. Any other outcome fails the test.
 */
export function problemsOf(load: () => unknown): string[] {
  try {
    load();
  } catch (error) {
    if (error instanceof PolicyError) {
      return error.message.split("\n");
    }
    throw error;
  }
  throw new Error("expected the policy to be refused");
}

import { describe, expect, it } from "vitest";

// Placeholder until the core lands with real tests. It proves that `pnpm check` finds and runs
// test files, so a broken Vitest setup fails the check instead of passing with nothing to run.
describe("the test setup", () => {
  it("runs a test file", () => {
    expect(true).toBe(true);
  });
});

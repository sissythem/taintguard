import { describe, expect, it } from "vitest";
import { parseCommandLine, UsageError } from "../../src/proxy/command-line.ts";

describe("parseCommandLine", () => {
  it("takes the upstream command and its arguments from after `--`", () => {
    const upstream = parseCommandLine(["--", "node", "server.ts", "--verbose"]);

    expect(upstream).toEqual({ command: "node", args: ["server.ts", "--verbose"] });
  });

  it.each([
    { problem: "no `--`", argv: ["node", "server.ts"], message: "Missing `--`" },
    {
      problem: "an option before `--`",
      argv: ["--policy", "--", "node"],
      message: "Unknown option",
    },
    { problem: "nothing after `--`", argv: ["--"], message: "Missing the upstream command" },
  ])("rejects a command line with $problem", ({ argv, message }) => {
    expect(() => parseCommandLine(argv)).toThrow(UsageError);
    expect(() => parseCommandLine(argv)).toThrow(message);
  });
});

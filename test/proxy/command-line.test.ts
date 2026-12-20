import { describe, expect, it } from "vitest";
import { parseCommandLine, UsageError } from "../../src/proxy/command-line.ts";

describe("parseCommandLine", () => {
  it("takes the policy, and the upstream command and its arguments from after `--`", () => {
    const options = parseCommandLine(["--policy", "policy.yaml", "--", "node", "server.ts", "-v"]);

    expect(options).toEqual({
      policyFile: "policy.yaml",
      decisionLogFile: undefined,
      upstream: { command: "node", args: ["server.ts", "-v"] },
    });
  });

  it("takes a decision log file, with the options in either order", () => {
    const options = parseCommandLine([
      "--decision-log",
      "decisions.jsonl",
      "--policy",
      "policy.yaml",
      "--",
      "node",
    ]);

    expect(options).toMatchObject({
      policyFile: "policy.yaml",
      decisionLogFile: "decisions.jsonl",
    });
  });

  it("leaves options after `--` to the upstream command", () => {
    const options = parseCommandLine(["--policy", "p.yaml", "--", "node", "--policy", "other"]);

    expect(options.upstream.args).toEqual(["--policy", "other"]);
  });

  it.each([
    { problem: "no `--`", argv: ["--policy", "p.yaml", "node"], message: "Missing `--`" },
    { problem: "no policy", argv: ["--", "node"], message: "Missing `--policy <file>`" },
    {
      problem: "only a decision log",
      argv: ["--decision-log", "log", "--", "node"],
      message: "Missing `--policy <file>`",
    },
    { problem: "a policy with no file", argv: ["--policy", "--", "node"], message: "needs a file" },
    {
      problem: "a policy followed by another option",
      argv: ["--policy", "--decision-log", "log", "--", "node"],
      message: "needs a file",
    },
    {
      problem: "an empty policy name",
      argv: ["--policy", "", "--", "node"],
      message: "needs a file",
    },
    {
      problem: "a repeated policy",
      argv: ["--policy", "a.yaml", "--policy", "b.yaml", "--", "node"],
      message: "`--policy` is given more than once",
    },
    {
      problem: "a repeated decision log",
      argv: ["--policy", "p", "--decision-log", "a", "--decision-log", "b", "--", "node"],
      message: "`--decision-log` is given more than once",
    },
    {
      problem: "an unknown option",
      argv: ["--policy", "p.yaml", "--verbose", "--", "node"],
      message: 'Unknown option before `--`: "--verbose"',
    },
    {
      problem: "an option written with `=`",
      argv: ["--policy=p.yaml", "--", "node"],
      message: "Unknown option",
    },
    {
      problem: "a stray value",
      argv: ["p.yaml", "--policy", "p.yaml", "--", "node"],
      message: "Unknown option",
    },
    {
      problem: "nothing after `--`",
      argv: ["--policy", "p.yaml", "--"],
      message: "Missing the upstream command",
    },
  ])("rejects a command line with $problem", ({ argv, message }) => {
    expect(() => parseCommandLine(argv)).toThrow(UsageError);
    expect(() => parseCommandLine(argv)).toThrow(message);
  });
});

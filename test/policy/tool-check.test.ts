import type { Tool } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import type { Policy } from "../../src/policy/policy.ts";
import {
  AmbiguousToolsError,
  type CheckedPolicy,
  checkPolicyAgainstTools,
} from "../../src/policy/tool-check.ts";
import { problemsOf } from "../support/policy-problems.ts";

const file = "policy.yaml";

/** The `tools` of an invented email server's `tools/list` result. */
const emailServerTools: readonly Tool[] = [
  {
    name: "read_email",
    description: "Reads the newest email.",
    inputSchema: { type: "object", properties: { folder: { type: "string" } } },
  },
  {
    name: "send_email",
    inputSchema: {
      type: "object",
      properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } },
      required: ["to"],
    },
  },
  { name: "list_contacts", inputSchema: { type: "object" } },
];

const policy: Policy = {
  sources: ["read_email"],
  sinks: [{ tool: "send_email", argument: "to", whenUnproven: "ask" }],
  trustedTools: ["list_contacts"],
  allowlist: ["friend@example.org"],
};

function problemsChecking(checked: Policy, tools: readonly Tool[] = emailServerTools): string[] {
  return problemsOf(() => checkPolicyAgainstTools(checked, tools, file));
}

function withSink(tool: string, argument: string): Policy {
  return { ...policy, sinks: [{ tool, argument, whenUnproven: "block" }] };
}

describe("checkPolicyAgainstTools", () => {
  it("returns the policy unchanged when the upstream offers its every tool and argument", () => {
    expect(checkPolicyAgainstTools(policy, emailServerTools, file)).toEqual(policy);
  });

  it("marks only a policy it has checked as checked", () => {
    // @ts-expect-error a policy that skipped the check must not pass for a checked one
    const unchecked: CheckedPolicy = policy;

    expect(unchecked).toBe(policy);
  });

  it("refuses a sink on a tool the upstream does not have, and lists the tools it has", () => {
    expect(problemsChecking(withSink("send_mail", "to"))).toEqual([
      'policy.yaml: sinks[0].tool: the upstream server has no tool "send_mail"; it has "list_contacts", "read_email", "send_email"',
    ]);
  });

  it("refuses a sink whose argument the tool does not take, and lists the arguments it takes", () => {
    expect(problemsChecking(withSink("send_email", "To"))).toEqual([
      'policy.yaml: sinks[0].argument: "send_email" takes no argument "To"; it takes "body", "subject", "to"',
    ]);
  });

  it("refuses a sink on a tool that takes no arguments at all", () => {
    expect(problemsChecking(withSink("list_contacts", "query"))).toEqual([
      'policy.yaml: sinks[0].argument: "list_contacts" takes no argument "query"; it takes none',
    ]);
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
    "refuses a sink on %s, which every object has but the tool does not declare",
    (argument) => {
      expect(problemsChecking(withSink("send_email", argument))).toEqual([
        expect.stringContaining(`takes no argument ${JSON.stringify(argument)}`),
      ]);
    },
  );

  it.each([
    { what: "a tool name", sink: ["send_email ", "to"], problem: 'has no tool "send_email "' },
    { what: "an argument name", sink: ["send_email", "to "], problem: 'takes no argument "to "' },
  ])(
    "refuses $what with a trailing space instead of trimming it",
    ({ sink: [tool, argument], problem }) => {
      expect(problemsChecking(withSink(String(tool), String(argument)))).toEqual([
        expect.stringContaining(problem),
      ]);
    },
  );

  it("refuses an unknown source and an unknown trusted tool, reporting both", () => {
    const misspelt: Policy = { ...policy, sources: ["read_mail"], trustedTools: ["contacts"] };

    expect(problemsChecking(misspelt)).toEqual([
      expect.stringMatching(
        /^policy\.yaml: sources\[0\]: the upstream server has no tool "read_mail";/,
      ),
      expect.stringMatching(
        /^policy\.yaml: trustedTools\[0\]: the upstream server has no tool "contacts";/,
      ),
    ]);
  });

  it("does not match a tool name the upstream lists only with different case", () => {
    const shouting: Policy = { ...policy, sources: ["READ_EMAIL"] };

    expect(problemsChecking(shouting)).toEqual([
      expect.stringContaining('has no tool "READ_EMAIL"'),
    ]);
  });

  it("refuses an upstream that lists one tool name twice, since the policy could not tell which it means", () => {
    const tools = [
      ...emailServerTools,
      { name: "send_email", inputSchema: { type: "object" as const } },
    ];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
      new AmbiguousToolsError(["send_email"]),
    );
  });

  it("keeps upstream tools whose names differ only in case as different tools", () => {
    const tools = [
      ...emailServerTools,
      { name: "Send_Email", inputSchema: { type: "object" as const } },
    ];

    expect(checkPolicyAgainstTools(policy, tools, file)).toEqual(policy);
  });
});

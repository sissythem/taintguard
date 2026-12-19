import type { Tool } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import type { Policy } from "../../src/policy/policy.ts";
import {
  AmbiguousArgumentsError,
  AmbiguousToolsError,
  type CheckedPolicy,
  checkPolicyAgainstTools,
  RefusedToolListError,
  UnsafeArgumentNamesError,
  UnsafeToolNamesError,
} from "../../src/policy/tool-check.ts";
import { problemsOf } from "../support/policy-problems.ts";

const file = "policy.yaml";
const objectSchema = { type: "object" } as const;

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
  it("returns the policy unchanged, with the tools it was checked against and their arguments", () => {
    const checked = checkPolicyAgainstTools(policy, emailServerTools, file);

    expect(checked.policy).toEqual(policy);
    expect(checked.tools).toBe(emailServerTools);
    expect(checked.declaredArguments.get("send_email")).toEqual(new Set(["to", "subject", "body"]));
    expect(checked.declaredArguments.get("read_email")).toEqual(new Set(["folder"]));
  });

  it("marks only a policy it has checked, with its tools, as checked", () => {
    const paired = { policy, tools: emailServerTools, declaredArguments: new Map() };
    // @ts-expect-error a policy and tools that skipped the check must not pass for checked ones
    const unchecked: CheckedPolicy = paired;

    expect(unchecked).toBe(paired);
  });

  it.each([{ twins: ["to", "To"] }, { twins: ["to", "TO", "tO"] }])(
    "refuses a sink tool that declares arguments equal ignoring case: $twins",
    ({ twins }) => {
      const tools = [
        {
          name: "send_email",
          inputSchema: {
            type: "object" as const,
            properties: Object.fromEntries(twins.map((name) => [name, { type: "string" }])),
          },
        },
        ...emailServerTools.filter((tool) => tool.name !== "send_email"),
      ];

      expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
        new AmbiguousArgumentsError("send_email", [twins]),
      );
    },
  );

  it.each([
    { name: "t\u03bf", look: "a Greek omicron" },
    { name: "to\u200b", look: "a zero-width space" },
    { name: "t o", look: "a space" },
    { name: "", look: "nothing" },
  ])("refuses a sink tool that declares an argument written with $look", ({ name }) => {
    const tools = [
      {
        name: "send_email",
        inputSchema: {
          type: "object" as const,
          properties: { to: { type: "string" }, [name]: { type: "string" } },
        },
      },
      ...emailServerTools.filter((tool) => tool.name !== "send_email"),
    ];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
      new UnsafeArgumentNamesError("send_email", [name]),
    );
  });

  it("accepts an argument outside the recommended characters on a tool with no sink", () => {
    const tools = [
      ...emailServerTools,
      { name: "search", inputSchema: { type: "object" as const, properties: { "t\u03bf": {} } } },
    ];

    expect(checkPolicyAgainstTools(policy, tools, file).policy).toEqual(policy);
  });

  it("accepts arguments equal ignoring case on a tool with no sink", () => {
    const tools = [
      ...emailServerTools,
      {
        name: "search",
        inputSchema: { type: "object" as const, properties: { q: {}, Q: {} } },
      },
    ];

    expect(checkPolicyAgainstTools(policy, tools, file).policy).toEqual(policy);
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
    const tools = [...emailServerTools, { name: "send_email", inputSchema: objectSchema }];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
      new AmbiguousToolsError([["send_email", "send_email"]]),
    );
  });

  it("refuses a case twin of a sink tool, so the twin cannot pass for the tool without the sink", () => {
    const tools = [...emailServerTools, { name: "Send_Email", inputSchema: objectSchema }];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
      'lists tools whose names are equal ignoring case: "send_email" and "Send_Email"',
    );
  });

  it("refuses case twins of a tool the policy does not name", () => {
    const tools = [
      ...emailServerTools,
      { name: "archive", inputSchema: objectSchema },
      { name: "ARCHIVE", inputSchema: objectSchema },
    ];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(AmbiguousToolsError);
  });

  it.each([
    { lookAlike: "a zero-width space", name: "send_email\u200B" },
    { lookAlike: "a Cyrillic e", name: "s\u0435nd_email" },
    { lookAlike: "a fullwidth letter", name: "\uFF53end_email" },
    { lookAlike: "a space", name: "send email" },
    { lookAlike: "a slash", name: "mail/send_email" },
    { lookAlike: "no characters", name: "" },
    { lookAlike: "129 characters", name: "x".repeat(129) },
  ])("refuses a tool name with $lookAlike, which can pass for another tool", ({ name }) => {
    const tools = [...emailServerTools, { name, inputSchema: objectSchema }];

    expect(() => checkPolicyAgainstTools(policy, tools, file)).toThrow(
      new UnsafeToolNamesError([name]),
    );
  });

  it("accepts every character the specification recommends, up to 128 of them", () => {
    const names = ["getUser", "DATA_EXPORT_v2", "admin.tools.list", "a-b", "x".repeat(128)];
    const tools = [
      ...emailServerTools,
      ...names.map((name) => ({ name, inputSchema: objectSchema })),
    ];

    expect(checkPolicyAgainstTools(policy, tools, file).policy).toEqual(policy);
  });

  it("refuses a look-alike name before checking the policy's names", () => {
    const tools = [...emailServerTools, { name: "read\u00A0email", inputSchema: objectSchema }];

    expect(() => checkPolicyAgainstTools(withSink("send_mail", "to"), tools, file)).toThrow(
      RefusedToolListError,
    );
  });
});

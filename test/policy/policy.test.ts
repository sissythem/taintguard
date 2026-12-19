import { describe, expect, it } from "vitest";
import { parsePolicy } from "../../src/policy/policy.ts";
import { problemsOf } from "../support/policy-problems.ts";

const file = "policy.yaml";

const examplePolicy = `
sources:
  - read_email
sinks:
  - tool: send_email
    argument: to
    whenUnproven: ask
trustedTools:
  - list_contacts
allowlist:
  - friend@example.org
`;

const oneSink = "sinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

function problemsIn(text: string): string[] {
  return problemsOf(() => parsePolicy(text, file));
}

describe("parsePolicy", () => {
  it("reads sources, sinks, trusted tools and the allowlist", () => {
    const policy = parsePolicy(examplePolicy, file);

    expect(policy).toEqual({
      sources: ["read_email"],
      sinks: [{ tool: "send_email", argument: "to", whenUnproven: "ask" }],
      trustedTools: ["list_contacts"],
      allowlist: ["friend@example.org"],
    });
  });

  it("treats left-out sources, trusted tools and allowlist as empty", () => {
    const policy = parsePolicy(
      "sinks:\n  - { tool: send_email, argument: to, whenUnproven: block }\n",
      file,
    );

    expect(policy).toEqual({
      sources: [],
      sinks: [{ tool: "send_email", argument: "to", whenUnproven: "block" }],
      trustedTools: [],
      allowlist: [],
    });
  });

  describe("refuses a missing or malformed field", () => {
    it.each([
      {
        field: "a sink's whenUnproven",
        text: "sinks:\n  - { tool: send_email, argument: to }\n",
        problem: 'policy.yaml: sinks[0].whenUnproven: missing; add "ask" or "block"',
      },
      {
        field: "a sink's argument",
        text: "sinks:\n  - { tool: send_email, whenUnproven: ask }\n",
        problem: "policy.yaml: sinks[0].argument: missing; add an argument name",
      },
      {
        field: "the sinks",
        text: "sources: [read_email]\n",
        problem: "policy.yaml: sinks: missing; add a list",
      },
    ])("names $field when it is missing", ({ text, problem }) => {
      expect(problemsIn(text)).toEqual([problem]);
    });

    it("refuses a whenUnproven that is neither ask nor block", () => {
      const text = "sinks:\n  - { tool: send_email, argument: to, whenUnproven: warn }\n";

      expect(problemsIn(text)).toEqual([
        'policy.yaml: sinks[0].whenUnproven: must be "ask" or "block", not the text "warn"',
      ]);
    });

    it("refuses a policy with no sinks, which would guard nothing", () => {
      expect(problemsIn("sinks: []\n")).toEqual([
        "policy.yaml: sinks: must list at least one sink; a policy with no sinks guards nothing",
      ]);
    });

    it.each([
      { what: "an empty file", text: "" },
      { what: "a comment only", text: "# nothing yet\n" },
    ])("refuses $what, which guards nothing", ({ text }) => {
      expect(problemsIn(text)).toEqual([
        'policy.yaml: must be a mapping with the keys "sources", "sinks", "trustedTools", "allowlist", not empty (null)',
      ]);
    });

    it("refuses a list at the top level", () => {
      expect(problemsIn("- read_email\n")).toEqual([
        'policy.yaml: must be a mapping with the keys "sources", "sinks", "trustedTools", "allowlist", not a list',
      ]);
    });

    it.each([
      { what: "an empty tool name", entry: '{ tool: "", argument: to, whenUnproven: ask }' },
      {
        what: "an empty argument name",
        entry: '{ tool: send_email, argument: "", whenUnproven: ask }',
      },
    ])("refuses $what", ({ entry }) => {
      expect(problemsIn(`sinks:\n  - ${entry}\n`)).toEqual([
        expect.stringMatching(/^policy\.yaml: sinks\[0\]\.(tool|argument): must not be empty;/),
      ]);
    });

    it("reports every problem in the file at once", () => {
      const text = "sources: [1]\nsinks:\n  - { tool: send_email, whenUnproven: warn }\n";

      expect(problemsIn(text)).toHaveLength(3);
    });
  });

  describe("refuses keys it does not know, so a typo is never ignored", () => {
    it.each([
      {
        where: "at the top level",
        text: "trustedTool: [list_contacts]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n",
        problem:
          'policy.yaml: unknown key "trustedTool"; the keys allowed here are "sources", "sinks", "trustedTools", "allowlist"',
      },
      {
        where: "in a sink",
        text: "sinks:\n  - { tool: send_email, argument: to, whenUnproven: ask, whenUnprovn: block }\n",
        problem:
          'policy.yaml: sinks[0]: unknown key "whenUnprovn"; the keys allowed here are "tool", "argument", "whenUnproven"',
      },
      {
        where: "named __proto__",
        text: "__proto__: { polluted: true }\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n",
        problem:
          'policy.yaml: unknown key "__proto__"; the keys allowed here are "sources", "sinks", "trustedTools", "allowlist"',
      },
    ])("refuses an unknown key $where", ({ text, problem }) => {
      expect(problemsIn(text)).toEqual([problem]);
    });

    it("does not pollute Object.prototype through a __proto__ key", () => {
      problemsIn("__proto__: { polluted: true }\nsinks: []\n");

      expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    });
  });

  describe("refuses entries that contradict or repeat each other", () => {
    it("refuses a tool that is both a source and trusted", () => {
      const text = examplePolicy.replace(
        "trustedTools:\n  - list_contacts",
        "trustedTools:\n  - list_contacts\n  - read_email",
      );

      expect(problemsIn(text)).toEqual([
        'policy.yaml: trustedTools[1]: "read_email" is also in sources; a tool\'s output is either untrusted or trusted, so remove it from one',
      ]);
    });

    it("refuses a trusted tool that also has a sink, whose output could echo what was sent", () => {
      const text = `${oneSink}trustedTools: [send_email]\n`;

      expect(problemsIn(text)).toEqual([
        'policy.yaml: trustedTools[0]: "send_email" has a sink; its output can repeat the values sent to it, so it cannot be trusted',
      ]);
    });

    it("accepts a source that also has a sink", () => {
      const text = `${oneSink}sources: [send_email]\n`;

      expect(parsePolicy(text, file).sources).toEqual(["send_email"]);
    });

    it("refuses the same sink listed twice, even when the two disagree on approval", () => {
      const text = [
        "sinks:",
        "  - { tool: send_email, argument: to, whenUnproven: block }",
        "  - { tool: send_email, argument: to, whenUnproven: ask }",
        "",
      ].join("\n");

      expect(problemsIn(text)).toEqual([
        "policy.yaml: sinks[1]: the sink send_email.to is already listed at sinks[0]; keep one",
      ]);
    });

    it.each([
      { list: "sources", value: "read_email" },
      { list: "trustedTools", value: "list_contacts" },
      { list: "allowlist", value: "friend@example.org" },
    ])("refuses a repeated entry in $list", ({ list, value }) => {
      const text = examplePolicy.replace(
        `${list}:\n  - ${value}`,
        `${list}:\n  - ${value}\n  - ${value}`,
      );

      expect(problemsIn(text)).toEqual([
        `policy.yaml: ${list}[1]: "${value}" is already listed at ${list}[0]; keep one`,
      ]);
    });

    it("reports every repeat of an entry, not only the first", () => {
      const text = `${oneSink}sources: [read_email, read_email, read_email]\n`;

      expect(problemsIn(text)).toEqual([
        'policy.yaml: sources[1]: "read_email" is already listed at sources[0]; keep one',
        'policy.yaml: sources[2]: "read_email" is already listed at sources[0]; keep one',
      ]);
    });

    it("keeps entries that differ only in case as different entries", () => {
      const text = `${oneSink}allowlist: [Friend@example.org, friend@example.org]\n`;

      expect(parsePolicy(text, file).allowlist).toEqual([
        "Friend@example.org",
        "friend@example.org",
      ]);
    });

    it("keeps sinks whose tool and argument only join into the same text as different sinks", () => {
      const text = [
        "sinks:",
        "  - { tool: a, argument: b.c, whenUnproven: ask }",
        "  - { tool: a.b, argument: c, whenUnproven: ask }",
        "",
      ].join("\n");

      expect(parsePolicy(text, file).sinks).toHaveLength(2);
    });

    it.each([
      { what: "an empty", value: '""' },
      { what: "a whitespace-only", value: '"  "' },
      { what: "an invisible-only", value: '"\\u200B"' },
    ])("refuses $what allowlist entry, which would be trusted at every sink", ({ value }) => {
      const text = examplePolicy.replace("  - friend@example.org", `  - ${value}`);

      expect(problemsIn(text)).toEqual([
        "policy.yaml: allowlist[0]: must not be blank, because a blank value would be trusted at every sink",
      ]);
    });
  });

  describe("reads YAML safely", () => {
    it("keeps no, yes, on and off as tool names, not booleans", () => {
      const text =
        "sources: [no, yes, on, off]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

      expect(parsePolicy(text, file).sources).toEqual(["no", "yes", "on", "off"]);
    });

    it.each([
      {
        what: "a number",
        value: "123",
        problem: "must be a tool name, not the number 123; put it in quotes if it is meant as text",
      },
      { what: "null", value: "~", problem: "must be a tool name, not empty (null)" },
      {
        what: "a boolean",
        value: "true",
        problem:
          "must be a tool name, not the boolean true; put it in quotes if it is meant as text",
      },
    ])("refuses $what where a tool name belongs", ({ value, problem }) => {
      const text = `sources: [${value}]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n`;

      expect(problemsIn(text)).toEqual([`policy.yaml: sources[0]: ${problem}`]);
    });

    it.each([
      { list: "trustedTools", value: "123", problem: "must be a tool name, not the number 123" },
      {
        list: "trustedTools",
        value: "false",
        problem: "must be a tool name, not the boolean false",
      },
      { list: "allowlist", value: "123", problem: "must be text, not the number 123" },
      { list: "allowlist", value: "false", problem: "must be text, not the boolean false" },
    ])("refuses $value in $list rather than turning it into text", ({ list, value, problem }) => {
      const text = `${oneSink}${list}: [${value}]\n`;

      expect(problemsIn(text)).toEqual([
        `policy.yaml: ${list}[0]: ${problem}; put it in quotes if it is meant as text`,
      ]);
    });

    it("reads an unquoted date as the text written, not a date", () => {
      const text =
        "allowlist: [2026-12-19]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

      expect(parsePolicy(text, file).allowlist).toEqual(["2026-12-19"]);
    });

    it("refuses a duplicate key, naming it with its line and column", () => {
      const text = "sinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\nsinks: []\n";

      expect(problemsIn(text)).toEqual([
        'policy.yaml: line 3, column 1: the key "sinks" is repeated; keep one',
      ]);
    });

    it("refuses a key that is a list, which YAML allows but a policy cannot name", () => {
      const text = `? [sources]\n: [read_email]\n${oneSink}`;

      expect(problemsIn(text)).toEqual([
        expect.stringMatching(/^policy\.yaml: line 1, column 3: /),
      ]);
    });

    it("names a null key as it was written", () => {
      expect(problemsIn(`~: read_email\n${oneSink}`)).toEqual([
        expect.stringContaining('unknown key "~"'),
      ]);
    });

    it("refuses a YAML syntax error, naming its line and column", () => {
      const text = "sources: [read_email\nsinks: []\n";

      expect(problemsIn(text)).toEqual([
        expect.stringMatching(/^policy\.yaml: line 2, column 1: /),
      ]);
    });

    it("refuses an alias before expanding it, so a billion-laughs file fails at once", () => {
      const levels = Array.from(
        { length: 10 },
        (_, level) => `l${level + 1}: &l${level + 1} [${Array(10).fill(`*l${level}`).join(", ")}]`,
      );
      const text = ["l0: &l0 [lol]", ...levels, "sinks: []", ""].join("\n");

      const problems = problemsIn(text);

      expect(problems).toContain(
        "policy.yaml: line 2, column 10: remove the alias *l0; write the value out instead",
      );
    });

    it("refuses an anchor even with no alias, since a policy has no use for one", () => {
      const text =
        "sources: &tools [read_email]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

      expect(problemsIn(text)).toEqual([
        "policy.yaml: line 1, column 17: remove the anchor &tools; a policy has no use for one",
      ]);
    });

    it("does not let a merge key add an allowlist entry", () => {
      const text =
        "<<: { allowlist: [attacker@example.com] }\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

      expect(problemsIn(text)).toEqual([expect.stringContaining('unknown key "<<"')]);
    });

    it.each([
      { directive: "%YAML 1.1" },
      { directive: "%YAML 1.2" },
      { directive: "%TAG !e! tag:example.com,2026:" },
      { directive: "%TAG !! tag:yaml.org,2002:" },
      { directive: "%FOO bar" },
    ])("refuses the directive $directive, even one that changes nothing", ({ directive }) => {
      const text = `# a comment first\n${directive}\n---\n${examplePolicy}`;

      expect(problemsIn(text)).toEqual([
        "policy.yaml: line 2, column 1: remove the `%` directive; a policy is always read as YAML 1.2",
      ]);
    });

    it("refuses a %YAML 1.1 line instead of reading no as false", () => {
      const text = `%YAML 1.1\n---\nsources: [no]\n${oneSink}`;

      expect(problemsIn(text)).toEqual([
        "policy.yaml: line 1, column 1: remove the `%` directive; a policy is always read as YAML 1.2",
      ]);
    });

    it.each([
      { tag: "!!binary", value: "!!binary cmVhZF9lbWFpbA==" },
      { tag: "!!set", value: "!!set { read_email }" },
      { tag: "!!timestamp", value: "!!timestamp 2026-12-19" },
      { tag: "!!str", value: "!!str read_email" },
      { tag: "!custom", value: "!custom read_email" },
    ])("refuses the tag $tag", ({ tag, value }) => {
      const text = `sources: [${value}]\nsinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n`;

      expect(problemsIn(text)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^policy\\.yaml: line 1, column \\d+: remove the tag ${tag}; write the value as plain text$`,
          ),
        ),
      ]);
    });

    it("refuses a deeply nested file with a policy error instead of crashing", () => {
      const text = `sources: ${"[".repeat(5_000)}${"]".repeat(5_000)}\n`;

      expect(problemsIn(text)).toContainEqual(expect.stringMatching(/^policy\.yaml: line 1, /));
    });

    it("refuses a file with two documents", () => {
      const text = `${examplePolicy}---\nsinks: []\n`;

      expect(problemsIn(text)).toEqual([
        expect.stringMatching(
          /: a policy file holds one YAML document; remove the `---` and what follows$/,
        ),
      ]);
    });

    it("lists the first problems of a long file, then how many more there are", () => {
      const text = `${oneSink}sources: [${Array(50).fill("read_email").join(", ")}]\n`;

      const problems = problemsIn(text);

      expect(problems).toHaveLength(21);
      expect(problems.at(-1)).toBe("policy.yaml: and 29 more problems");
    });
  });
});

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockUpstreamStartupLine } from "../fixtures/mock-upstream-values.ts";
import { connectHost, eras } from "../support/host.ts";
import {
  mockUpstreamPolicy,
  ProxyProcess,
  proxyArgs,
  proxyEntry,
} from "../support/proxy-process.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "taintguard-start-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function policyFileWith(contents: string): Promise<string> {
  const path = join(directory, "policy.yaml");
  await writeFile(path, contents);
  return path;
}

const onlySinkOnTheLastPage =
  "sinks:\n  - { tool: send_message, argument: to, whenUnproven: block }\n";

describe("the proxy at start-up", () => {
  it.each([
    {
      problem: "no policy",
      args: () => [proxyEntry, "--", process.execPath, "-e", ""],
      code: 2,
      message: "Missing `--policy <file>`",
    },
    {
      problem: "an unknown option",
      args: () => [proxyEntry, "--policy", "p.yaml", "--strict", "--", "node"],
      code: 2,
      message: 'Unknown option before `--`: "--strict"',
    },
    {
      problem: "a policy file that does not exist",
      args: () => proxyArgs({ policy: join(directory, "missing.yaml") }),
      code: 3,
      message: "missing.yaml: cannot be read (ENOENT)",
    },
    {
      problem: "a decision log that cannot be opened",
      args: () => proxyArgs({ decisionLog: join(directory, "no-such-directory", "log.jsonl") }),
      code: 1,
      message: "Could not open the decision log",
    },
    {
      problem: "an upstream command that cannot start",
      args: () => [
        proxyEntry,
        "--policy",
        mockUpstreamPolicy,
        "--",
        "taintguard-test-no-such-command",
      ],
      code: 1,
      message: "Could not start the upstream server `taintguard-test-no-such-command`.",
    },
  ])("stops on $problem with exit code $code, explaining why on stderr", async (startup) => {
    const proxy = new ProxyProcess(startup.args());

    const exit = await proxy.exited();

    expect(exit.code).toBe(startup.code);
    expect(exit.stderr).toContain(startup.message);
    expect(proxy.stdoutLines).toEqual([]);
  });

  it("refuses a policy that breaks the schema before starting the upstream", async () => {
    const policy = await policyFileWith("sinks:\n  - { tool: send_message, argument: to }\n");
    const proxy = new ProxyProcess(proxyArgs({ policy }));

    const exit = await proxy.exited();

    expect(exit.code).toBe(3);
    expect(exit.stderr).toContain("sinks[0].whenUnproven: missing");
    expect(exit.stderr).not.toContain(mockUpstreamStartupLine);
  });

  it("refuses a policy that names a tool the upstream does not have", async () => {
    const policy = await policyFileWith(
      "sinks:\n  - { tool: send_mail, argument: to, whenUnproven: block }\n",
    );
    const proxy = new ProxyProcess(proxyArgs({ policy }));

    const exit = await proxy.exited();

    expect(exit.code).toBe(3);
    expect(exit.stderr).toContain('sinks[0].tool: the upstream server has no tool "send_mail"');
  });

  it.each([
    { lookAlike: "a zero-width space", name: "send_message\u200B" },
    { lookAlike: "a Cyrillic e", name: "s\u0435nd_message" },
  ])(
    "refuses an upstream that lists a look-alike of a sink tool with $lookAlike",
    async ({ name }) => {
      const proxy = new ProxyProcess(proxyArgs({ upstreamOptions: ["--add-tool", name] }));

      const exit = await proxy.exited();

      expect(exit.code).toBe(3);
      expect(exit.stderr).toContain("names are not 1 to 128 of the characters");
      expect(exit.stderr).toContain(JSON.stringify(name));
      expect(proxy.stdoutLines).toEqual([]);
    },
  );

  it("refuses a sink tool that declares two arguments equal ignoring case", async () => {
    const proxy = new ProxyProcess(proxyArgs({ upstreamOptions: ["--declare-argument", "To"] }));

    const exit = await proxy.exited();

    expect(exit.code).toBe(3);
    expect(exit.stderr).toContain(
      'declares arguments whose names are equal ignoring case: "to" and "To"',
    );
    expect(proxy.stdoutLines).toEqual([]);
  });

  it("refuses a sink tool that declares an argument looking like the sink's, with a Greek letter", async () => {
    const proxy = new ProxyProcess(
      proxyArgs({ upstreamOptions: ["--declare-argument", "t\u03bf"] }),
    );

    const exit = await proxy.exited();

    expect(exit.code).toBe(3);
    expect(exit.stderr).toContain(
      `"send_message", which has a sink, declares arguments whose names are not 1 to 128 of the characters`,
    );
    expect(exit.stderr).toContain(JSON.stringify("t\u03bf"));
    expect(proxy.stdoutLines).toEqual([]);
  });

  it.each([
    { answer: "error", message: "The mock cannot list its tools." },
    { answer: "unsupported", message: "it does not declare the tools capability" },
  ])(
    "stops with exit code 1 and one line when the upstream's tool list is $answer",
    async ({ answer, message }) => {
      const proxy = new ProxyProcess(proxyArgs({ upstreamOptions: ["--tools-list", answer] }));

      const exit = await proxy.exited();

      expect(exit.code).toBe(1);
      const lines = exit.stderr.split("\n").filter((line) => line.startsWith("taintguard:"));
      expect(lines).toEqual([
        expect.stringContaining(`The upstream server's tool list could not be read: ${message}`),
      ]);
      expect(exit.stderr).not.toContain("    at ");
    },
  );

  it("refuses an upstream that lists a case twin of a sink tool", async () => {
    const proxy = new ProxyProcess(proxyArgs({ upstreamOptions: ["--add-tool", "Send_Message"] }));

    const exit = await proxy.exited();

    expect(exit.code).toBe(3);
    expect(exit.stderr).toContain('equal ignoring case: "send_message" and "Send_Message"');
  });

  it.each([
    { paging: "endless", message: "goes on past 100 pages", pages: 100 },
    { paging: "repeat", message: "repeats a cursor it has already given", pages: 2 },
  ])(
    "refuses an upstream whose tool list pages forever ($paging) after $pages pages",
    async ({ paging, message, pages }) => {
      const requests = join(directory, "requests.txt");
      const proxy = new ProxyProcess(
        proxyArgs({ upstreamOptions: ["--paging", paging, "--record-calls", requests] }),
      );

      const exit = await proxy.exited();

      expect(exit.code).toBe(3);
      expect(exit.stderr).toContain(message);
      expect((await readFile(requests, "utf8")).split("\n").filter(Boolean)).toHaveLength(pages);
    },
  );

  it("merges every page of the tool list before checking, so a sink on the last page is found", async () => {
    const policy = await policyFileWith(onlySinkOnTheLastPage);

    const host = await connectHost({}, proxyArgs({ policy }));
    const blocked = await host.client.callTool({
      name: "send_message",
      arguments: { to: "stranger@example.net" },
    });
    await host.client.close();

    expect(blocked.isError).toBe(true);
  });

  it.each(eras)(
    "serves the tool list checked at start-up to a $name host, and blocks a tool added later",
    async ({ options }) => {
      const host = await connectHost(
        options,
        proxyArgs({ upstreamOptions: ["--add-tool-later", "late_tool"] }),
      );

      const listed = await host.client.listTools();
      const result = await host.client.callTool({ name: "late_tool", arguments: {} });
      await host.client.close();

      expect(listed.tools.map((tool) => tool.name)).not.toContain("late_tool");
      expect(result.isError).toBe(true);
    },
  );

  // `/dev/full` opens but fails every write, so the log's first line, written at start-up, fails.
  // Linux has it, and CI runs there; macOS does not.
  it.runIf(existsSync("/dev/full"))(
    "stops with exit code 1 and one message when the decision log cannot be written at start-up",
    async () => {
      const proxy = new ProxyProcess(proxyArgs({ decisionLog: "/dev/full" }));

      const exit = await proxy.exited();

      expect(exit.code).toBe(1);
      expect(exit.stderr.split("Could not write the decision log.")).toHaveLength(2);
      expect(proxy.stdoutLines).toEqual([]);
    },
  );

  it("refuses a decision log that is the proxy's own stdout, which carries the protocol", async () => {
    const proxy = new ProxyProcess(proxyArgs({ decisionLog: "/dev/stdout" }));

    const exit = await proxy.exited();

    expect(exit.code).toBe(1);
    expect(exit.stderr).toContain("is the proxy's stdout");
    expect(proxy.stdoutLines).toEqual([]);
  });

  it("creates the decision log readable by its owner only", async () => {
    const decisionLog = join(directory, "decisions.jsonl");

    const host = await connectHost({}, proxyArgs({ decisionLog }));
    await host.client.close();

    expect((await stat(decisionLog)).mode & 0o777).toBe(0o600);
  });
});

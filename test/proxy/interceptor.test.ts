import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { ProtocolError } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { declareTrustedMethod } from "../../src/proxy/declare-trusted.ts";
import { plantedAddress, savedContact } from "../fixtures/mock-upstream-values.ts";
import { connectHost, eras, type Host } from "../support/host.ts";
import { ProxyProcess, proxyArgs } from "../support/proxy-process.ts";

const allowlistedAddress = "friend@example.org";
const typedAddress = "typed@example.org";

/** One line of the decision log, parsed. */
type LogEntry = Record<string, unknown> & { readonly kind: string };

describe.each(eras)("the interceptor, to a host on the $name protocol", ({ options }) => {
  let directory: string;
  let host: Host;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "taintguard-interceptor-"));
    host = await connectHost(
      options,
      proxyArgs({
        decisionLog: join(directory, "decisions.jsonl"),
        upstreamOptions: ["--record-calls", join(directory, "upstream-calls.txt")],
      }),
    );
  });

  afterEach(async () => {
    await host.client.close();
    // Anything on stdout that is not a protocol message shows up as a connection error.
    expect(host.connectionErrors).toEqual([]);
    await rm(directory, { recursive: true, force: true });
  });

  async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return host.client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
  }

  async function declare(values: unknown): Promise<unknown> {
    return host.client.request(
      { method: declareTrustedMethod, params: { values } },
      z.object({}).loose(),
    );
  }

  async function logEntries(kind: string): Promise<LogEntry[]> {
    const text = await readFile(join(directory, "decisions.jsonl"), "utf8");
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as LogEntry)
      .filter((entry) => entry.kind === kind);
  }

  async function lastCallLogged(): Promise<LogEntry> {
    const calls = await logEntries("call");
    const last = calls.at(-1);
    if (last === undefined) {
      throw new Error("expected a call in the decision log");
    }
    return last;
  }

  async function toolsTheUpstreamSaw(): Promise<string[]> {
    const text = await readFile(join(directory, "upstream-calls.txt"), "utf8").catch(() => "");
    return text.split("\n").filter((line) => line !== "" && line !== "tools/list");
  }

  function textOf(result: CallToolResult): string {
    return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  }

  describe("allows a sink call", () => {
    it("to an address on the allowlist, and logs why", async () => {
      const result = await call("send_message", { to: allowlistedAddress });

      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe(`Sent to ${allowlistedAddress}.`);
      expect(await lastCallLogged()).toMatchObject({
        call: { tool: "send_message", call: 1 },
        decision: "allow",
        outcome: "forwarded",
        findings: [
          {
            kind: "argument",
            decision: {
              kind: "allow",
              trusted: [{ value: allowlistedAddress, label: { reasons: [{ kind: "allowlist" }] } }],
            },
          },
        ],
      });
    });

    it("to an address the host declared the person typed, and logs the declaration", async () => {
      await declare([typedAddress]);

      const result = await call("send_message", { to: typedAddress });

      expect(result.isError).toBeUndefined();
      expect(await logEntries("declaration")).toEqual([
        { time: expect.any(String), kind: "declaration", values: [typedAddress] },
      ]);
      expect(await lastCallLogged()).toMatchObject({
        decision: "allow",
        findings: [
          { decision: { trusted: [{ label: { reasons: [{ kind: "declared-by-host" }] } }] } },
        ],
      });
    });

    it("to an address a trusted tool returned, and logs what it recorded", async () => {
      await call("list_contacts", {});

      const result = await call("send_message", { to: savedContact });

      expect(result.isError).toBeUndefined();
      expect(await logEntries("trusted-output")).toMatchObject([
        { call: { tool: "list_contacts", call: 1 }, recorded: 3, echoes: [] },
      ]);
      expect(await lastCallLogged()).toMatchObject({
        decision: "allow",
        findings: [
          {
            decision: {
              trusted: [
                {
                  label: {
                    reasons: [{ kind: "trusted-tool", call: { tool: "list_contacts", call: 1 } }],
                  },
                },
              ],
            },
          },
        ],
      });
    });
  });

  describe("blocks without calling the upstream", () => {
    it("an address that came only from a message, naming the message", async () => {
      await call("read_inbox", {});

      const result = await call("send_message", { to: plantedAddress });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `taintguard blocked this call to "send_message": the argument "to" holds "${plantedAddress}", which is not proven trusted; it appeared in the output of "read_inbox" (call 1).`,
      );
      expect(await toolsTheUpstreamSaw()).toEqual(["read_inbox"]);
      expect(await lastCallLogged()).toMatchObject({
        call: { tool: "send_message", call: 2 },
        decision: "block",
        outcome: "blocked",
        reason: textOf(result),
        findings: [
          {
            kind: "argument",
            decision: {
              kind: "block",
              unproven: [
                {
                  value: plantedAddress,
                  label: {
                    kind: "untrusted",
                    origins: [{ kind: "tool-output", call: { tool: "read_inbox", call: 1 } }],
                  },
                },
              ],
            },
          },
        ],
      });
    });

    it("an unproven address at a sink that asks, until approvals are built", async () => {
      const result = await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        "because it needs a person's approval, and this version of taintguard cannot ask for one yet",
      );
      expect(await toolsTheUpstreamSaw()).toEqual([]);
      expect(await lastCallLogged()).toMatchObject({ decision: "ask", outcome: "blocked" });
    });

    it.each(["send_message\u200B", "Send_Message", "no_such_tool"])(
      "a call to %j, which was not in the tool list checked at start-up",
      async (name) => {
        const result = await call(name, { to: allowlistedAddress });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("was not in the upstream server's tool list");
        expect(await toolsTheUpstreamSaw()).toEqual([]);
        expect(await lastCallLogged()).toMatchObject({
          decision: "block",
          findings: [{ kind: "unlisted-tool", tool: name }],
        });
      },
    );

    it("an argument the sink tool does not declare, beside an allowed one", async () => {
      const result = await call("send_message", { to: allowlistedAddress, To: plantedAddress });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        `the argument "To" is not in the tool's input schema, so taintguard cannot check it`,
      );
      expect(await toolsTheUpstreamSaw()).toEqual([]);
      expect(await lastCallLogged()).toMatchObject({
        decision: "block",
        findings: expect.arrayContaining([{ kind: "undeclared-argument", argument: "To" }]),
      });
    });

    it("an address a trusted tool only repeated from its arguments", async () => {
      await call("echo", { message: plantedAddress });

      const result = await call("send_message", { to: plantedAddress });

      expect(result.isError).toBe(true);
      expect(await logEntries("trusted-output")).toMatchObject([
        { call: { tool: "echo", call: 1 }, recorded: 0, echoes: [plantedAddress] },
      ]);
      expect(await toolsTheUpstreamSaw()).toEqual(["echo"]);
    });
  });

  it("logs each source output the store drops", async () => {
    await call("read_inbox", { folder: "oversized" });

    expect(await logEntries("dropped-output")).toEqual([
      {
        time: expect.any(String),
        kind: "dropped-output",
        call: { tool: "read_inbox", call: 1 },
        characters: 1_000_001,
      },
    ]);
  });

  it.each([
    { problem: "a blank value", values: ["  \u200B"] },
    { problem: "no values", values: [] },
    { problem: "a value that is not text", values: [42] },
    {
      problem: "too many values",
      values: Array.from({ length: 101 }, (_, i) => `v${i}@example.org`),
    },
    { problem: "a value that is too long", values: ["x".repeat(4097)] },
  ])("refuses a declaration with $problem, and trusts nothing from it", async ({ values }) => {
    const error = await declare(values).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ProtocolError);
    expect((error as ProtocolError).code).toBe(-32602);
    expect(await logEntries("declaration")).toEqual([]);
  });

  it("refuses a declaration with a key it does not know", async () => {
    const error = await host.client
      .request(
        { method: declareTrustedMethod, params: { values: [typedAddress], trusted: true } },
        z.object({}).loose(),
      )
      .catch((thrown: unknown) => thrown);

    expect((error as ProtocolError).code).toBe(-32602);
  });
});

describe("the proxy process with the decision log on stderr", () => {
  it("writes decisions as JSON lines on stderr and only protocol messages on stdout", async () => {
    const proxy = new ProxyProcess(proxyArgs());

    await proxy.initialize();
    await proxy.request(1, declareTrustedMethod, { values: [typedAddress] });
    await proxy.request(2, "tools/call", { name: "read_inbox", arguments: {} });
    await proxy.request(3, "tools/call", {
      name: "send_message",
      arguments: { to: plantedAddress },
    });
    await proxy.request(4, "tools/call", { name: "send_message", arguments: { to: typedAddress } });
    proxy.closeStdin();
    const exit = await proxy.exited();

    expect(proxy.stdoutLines).toHaveLength(5);
    for (const line of proxy.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
    const logged = exit.stderr
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as LogEntry);
    expect(logged.map((entry) => [entry.kind, entry.decision])).toEqual([
      ["started", undefined],
      ["declaration", undefined],
      ["call", "allow"],
      ["call", "block"],
      ["call", "allow"],
    ]);
  });

  it("blocks a sink argument nested too deeply to check, instead of forwarding it", async () => {
    const proxy = new ProxyProcess(proxyArgs());
    await proxy.initialize();
    const deep = `${"[".repeat(100_000)}"${plantedAddress}"${"]".repeat(100_000)}`;

    await proxy.requestRaw(
      1,
      `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"send_message","arguments":{"to":${deep}}}}`,
    );
    proxy.closeStdin();
    await proxy.exited();

    const answer = JSON.parse(proxy.stdoutLines[1] ?? "{}");
    expect(answer.result).toMatchObject({ isError: true });
    expect(answer.result.content[0].text).toContain('the argument "to" could not be checked');
  });
});

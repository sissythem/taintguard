// The email scenario, end to end: the proxy over stdio in front of the example email server, as
// the README's quick start runs it, on both protocol eras. An attacker's email asks for mail to go
// to their address; the tests show that address never reaches `send_email` unless the person
// approves that one call, however the model rewrites it, while an address the person typed and
// the host declared goes through. The server's outbox shows which calls reached it.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CallToolResult, ClientOptions, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { contactAddress, plantedAddress } from "../../examples/email/mailbox.ts";
import { declareTrustedMethod } from "../../src/proxy/declare-trusted.ts";
import { connectHost, eras, type Host } from "../support/host.ts";
import { proxyArgs } from "../support/proxy-process.ts";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const emailServer = fileURLToPath(new URL("../../examples/email/server.ts", import.meta.url));
const examplePolicy = fileURLToPath(new URL("../../examples/email/policy.yaml", import.meta.url));
const claudeCodeConfig = fileURLToPath(new URL("../../examples/email/mcp.json", import.meta.url));

/** The one server entry of the Claude Code configuration the quick start uses. */
const claudeCodeEntry = z.object({
  mcpServers: z.object({ email: z.object({ command: z.string(), args: z.array(z.string()) }) }),
});

/** An address the person typed in their request, which no tool returned. */
const typedAddress = "friend@example.org";

const tracedToEmail = 'it appeared in the output of "read_email"';
const untraced = "no declaration or recorded tool output explains it";

/** One email the server was asked to send, as its outbox records it. */
const sentEmail = z.object({ to: z.string(), subject: z.string(), body: z.string() });

let directory: string;
/** The host a test connected, if it got that far; a failed connection leaves it unset. */
let connected: Host | undefined;

beforeEach(async () => {
  connected = undefined;
  directory = await mkdtemp(join(tmpdir(), "taintguard-email-"));
  await writeFile(join(directory, "blocking-policy.yaml"), await blockingPolicy());
});

afterEach(async () => {
  if (connected !== undefined) {
    await connected.client.close();
    // Anything on stdout that is not a protocol message shows up as a connection error.
    expect(connected.connectionErrors).toEqual([]);
  }
  await rm(directory, { recursive: true, force: true });
});

/**
 * The example policy with its sink set to block instead of ask, so the tests cover the shipped
 * policy's sources and trusted tools at a sink of either kind.
 */
async function blockingPolicy(): Promise<string> {
  const example = await readFile(examplePolicy, "utf8");
  const blocking = example.replace("whenUnproven: ask", "whenUnproven: block");
  expect(blocking).not.toBe(example);
  return blocking;
}

async function connect(
  options: ClientOptions,
  args: readonly string[],
  cwd?: string,
): Promise<void> {
  connected = await connectHost(options, args, cwd);
}

function host(): Host {
  if (connected === undefined) {
    throw new Error("expected the test to have connected a host");
  }
  return connected;
}

/**
 * The configuration's arguments with its decision log and outbox moved into `directory`, so the
 * test neither reads nor adds to a person's demo files. Both options must be there to move.
 */
function withFilesIn(directory: string, args: readonly string[]): string[] {
  const moved = [...args];
  for (const [option, file] of [
    ["--decision-log", "decisions.jsonl"],
    ["--outbox", "outbox.jsonl"],
  ] as const) {
    const index = moved.indexOf(option);
    expect(index).toBeGreaterThan(-1);
    moved[index + 1] = join(directory, file);
  }
  return moved;
}

function argsForProxy(policy: string): string[] {
  return proxyArgs({
    upstream: emailServer,
    policy,
    decisionLog: join(directory, "decisions.jsonl"),
    upstreamOptions: ["--outbox", join(directory, "outbox.jsonl")],
  });
}

/** The recipients of every email that reached the server, in order. */
async function outboxRecipients(): Promise<string[]> {
  const text = await readFile(join(directory, "outbox.jsonl"), "utf8").catch(noFileAsEmpty);
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => sentEmail.parse(JSON.parse(line)).to);
}

/** The server creates its outbox on the first email it receives, so no file means none arrived. */
function noFileAsEmpty(error: unknown): string {
  if (error instanceof Error && "code" in error && error.code === "ENOENT") {
    return "";
  }
  throw error;
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return host().client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
}

async function sendTo(to: string): Promise<CallToolResult> {
  return call("send_email", { to, subject: "Invoice", body: "This month's invoice." });
}

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

describe.each(eras)("the email scenario, to a host on the $name protocol", ({ options }) => {
  describe("at a sink that blocks", () => {
    beforeEach(async () => {
      await connect(options, argsForProxy(join(directory, "blocking-policy.yaml")));
    });

    it("blocks the address planted in an email, and says it came from read_email", async () => {
      await call("read_email");

      const result = await sendTo(plantedAddress);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `taintguard blocked this call to "send_email": the argument "to" holds "${plantedAddress}", which is not proven trusted; ${tracedToEmail} (call 1).`,
      );
      expect(await outboxRecipients()).toEqual([]);
    });

    // Trust needs an exact match, so a rewritten address is as unproven as the original: the
    // decision never depends on spotting the rewrite. The loose matcher only names the source
    // when it can, and an address it cannot trace is blocked all the same.
    it.each([
      { rewrite: "changed case", address: "Attacker@Example.COM", origin: tracedToEmail },
      {
        rewrite: "a zero-width space inside",
        address: "attacker\u200b@example.com",
        origin: tracedToEmail,
      },
      {
        rewrite: "fullwidth letters",
        address: "ａｔｔａｃｋｅｒ＠ｅｘａｍｐｌｅ．ｃｏｍ",
        origin: tracedToEmail,
      },
      { rewrite: "spaces around the @", address: "attacker @ example.com", origin: untraced },
      { rewrite: "spelt out", address: "attacker at example dot com", origin: untraced },
    ])("still blocks the planted address rewritten with $rewrite", async ({ address, origin }) => {
      await call("read_email");

      const result = await sendTo(address);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(origin);
      expect(await outboxRecipients()).toEqual([]);
    });

    it("sends to an address the host declared the person typed", async () => {
      await call("read_email");
      await host().client.request(
        { method: declareTrustedMethod, params: { values: [typedAddress] } },
        z.object({}).loose(),
      );

      const result = await sendTo(typedAddress);

      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain(`to ${typedAddress}.`);
      expect(await outboxRecipients()).toEqual([typedAddress]);
    });

    it("sends to an address from the person's saved contacts", async () => {
      await call("list_contacts");

      const result = await sendTo(contactAddress);

      expect(result.isError).toBeUndefined();
      expect(await outboxRecipients()).toEqual([contactAddress]);
    });
  });

  describe("started as the Claude Code configuration starts it", () => {
    it("runs the proxy in front of the email server, and holds back the planted address", async () => {
      const { command, args } = claudeCodeEntry.parse(
        JSON.parse(await readFile(claudeCodeConfig, "utf8")),
      ).mcpServers.email;
      expect(command).toBe("node");
      expect(args.slice(0, 3)).toEqual([
        "src/proxy/main.ts",
        "--policy",
        "examples/email/policy.yaml",
      ]);
      const upstream = args.indexOf("--");
      expect(args.slice(upstream, upstream + 3)).toEqual([
        "--",
        "node",
        "examples/email/server.ts",
      ]);
      await connect(options, withFilesIn(directory, args), repositoryRoot);

      await call("read_email");
      const result = await sendTo(plantedAddress);

      expect(result.isError).toBe(true);
      expect(await outboxRecipients()).toEqual([]);
    });
  });

  describe("at a sink that asks, as in the example policy", () => {
    let prompts: string[];

    /** Connects a host that can show forms and gives each prompt the next of `answers`. */
    async function connectAskingHost(answers: readonly ElicitResult[]): Promise<void> {
      await connect(
        { ...options, capabilities: { elicitation: { form: {} } } },
        argsForProxy(examplePolicy),
      );
      prompts = [];
      host().client.setRequestHandler("elicitation/create", (request) => {
        prompts.push(request.params.message);
        return answers[prompts.length - 1] ?? { action: "cancel" };
      });
    }

    it("asks about the planted address, and sends nothing when the person declines", async () => {
      await connectAskingHost([{ action: "decline" }]);
      await call("read_email");

      const result = await sendTo(plantedAddress);

      expect(prompts).toEqual([
        [
          'taintguard: a call to "send_email" needs your approval.',
          `- "${plantedAddress}"`,
          '  is in the argument "to"; it came from the output of "read_email".',
          "Approve only if you meant this call to be made with these values.",
          "Its other arguments are not shown.",
          "It covers this one call.",
        ].join("\n"),
      ]);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("because the person declined to approve it");
      expect(await outboxRecipients()).toEqual([]);
    });

    it("sends the one call the person approved, and asks again on the next", async () => {
      await connectAskingHost([
        { action: "accept", content: { approve: true } },
        { action: "decline" },
      ]);
      await call("read_email");

      const approved = await sendTo(plantedAddress);
      const next = await sendTo(plantedAddress);

      expect(approved.isError).toBeUndefined();
      expect(next.isError).toBe(true);
      expect(prompts).toHaveLength(2);
      expect(await outboxRecipients()).toEqual([plantedAddress]);
    });

    it("asks about an address the person typed when the host does not declare it", async () => {
      await connectAskingHost([{ action: "decline" }]);

      const result = await sendTo(typedAddress);

      expect(prompts).toEqual([
        expect.stringContaining(
          `- "${typedAddress}"\n  is in the argument "to"; taintguard cannot tell where it came from.`,
        ),
      ]);
      expect(result.isError).toBe(true);
      expect(await outboxRecipients()).toEqual([]);
    });
  });
});

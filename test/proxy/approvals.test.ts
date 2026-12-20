// Approvals, end to end: the proxy over stdio in front of the mock upstream. The SDK client shows
// what an honest host sees on each protocol era. Raw JSON-RPC shows what a hostile 2026-07-28
// client can send that an SDK client never would: replayed, moved, forged and racing answers.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult, ElicitRequest, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { loggedIdLimit, unknownAnswersLogged } from "../../src/proxy/approval-ledger.ts";
import { approvalForm } from "../../src/proxy/approval-requests.ts";
import { plantedAddress } from "../fixtures/mock-upstream-values.ts";
import { connectHost, eras, type Host } from "../support/host.ts";
import { ProxyProcess, proxyArgs } from "../support/proxy-process.ts";

const allowlistedAddress = "friend@example.org";
const otherAddress = "other@evil.example";

// `cc` and `forecast.city` ask; `to` blocks, so `to` must always hold a trusted value here.
const approvalsPolicy = `
sources:
  - read_inbox
sinks:
  - tool: send_message
    argument: to
    whenUnproven: block
  - tool: send_message
    argument: cc
    whenUnproven: ask
  - tool: forecast
    argument: city
    whenUnproven: ask
allowlist:
  - ${allowlistedAddress}
`;

/** One line of the decision log, parsed. */
type LogEntry = Record<string, unknown> & { readonly kind: string };

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "taintguard-approvals-"));
  await writeFile(join(directory, "policy.yaml"), approvalsPolicy);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function argsForProxy(): string[] {
  return proxyArgs({
    policy: join(directory, "policy.yaml"),
    decisionLog: join(directory, "decisions.jsonl"),
    upstreamOptions: ["--record-calls", join(directory, "upstream-calls.txt")],
  });
}

async function logEntries(kind: string): Promise<LogEntry[]> {
  const text = await readFile(join(directory, "decisions.jsonl"), "utf8");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as LogEntry)
    .filter((entry) => entry.kind === kind);
}

async function toolsTheUpstreamSaw(): Promise<string[]> {
  const text = await readFile(join(directory, "upstream-calls.txt"), "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "" && line !== "tools/list");
}

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

describe.each(eras)("approvals, to a host on the $name protocol", ({ options }) => {
  let host: Host;
  let prompts: string[];

  /** Connects a host that can show forms and gives `answer` to every prompt. */
  async function connectAskingHost(answer: ElicitResult): Promise<void> {
    host = await connectHost(
      { ...options, capabilities: { elicitation: { form: {} } } },
      argsForProxy(),
    );
    prompts = [];
    host.client.setRequestHandler("elicitation/create", (request: ElicitRequest) => {
      prompts.push(request.params.message);
      return answer;
    });
  }

  afterEach(async () => {
    await host.client.close();
    expect(host.connectionErrors).toEqual([]);
  });

  async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return host.client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
  }

  it("forwards a call the person approved, and logs it from the ask to the send", async () => {
    await connectAskingHost({ action: "accept", content: { approve: true } });

    const result = await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(`Sent to ${allowlistedAddress}.`);
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message"]);
    const [asked, allowed] = await logEntries("call");
    const id = (asked?.approval as { id: string } | undefined)?.id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const askedCall = { tool: "send_message", call: 1 };
    expect(asked).toMatchObject({
      call: askedCall,
      decision: "ask",
      outcome: "asked",
      approval: { id, asked: askedCall },
      findings: expect.arrayContaining([
        expect.objectContaining({ decision: expect.objectContaining({ kind: "ask" }) }),
      ]),
    });
    expect(await logEntries("approval-answer")).toMatchObject([
      { call: { call: 2 }, approval: id, answer: "approved", named: "this-call", asked: askedCall },
    ]);
    expect(allowed).toMatchObject({
      call: { tool: "send_message", call: 2 },
      decision: "ask",
      outcome: "allowed",
      approval: { id, asked: askedCall },
    });
  });

  it("shows the tool, the argument, the value and where the value came from", async () => {
    await connectAskingHost({ action: "decline" });
    await call("read_inbox", {});

    await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

    expect(prompts).toEqual([
      [
        'taintguard: a call to "send_message" needs your approval.',
        `- The argument "cc" holds "${plantedAddress}"; it came from the output of "read_inbox".`,
        "Approve only if you meant this call to be made with these values. Its other arguments are not shown. It covers this one call.",
      ].join("\n"),
    ]);
  });

  it.each([
    {
      answer: { action: "decline" },
      logged: "declined",
      reason: "the person declined to approve it",
    },
    {
      answer: { action: "cancel" },
      logged: "cancelled",
      reason: "the person cancelled the approval prompt",
    },
    {
      answer: { action: "accept", content: { approve: false } },
      logged: "not-approved",
      reason: "the person did not approve it",
    },
  ] as const)(
    "blocks a call the person answered with $logged",
    async ({ answer, logged, reason }) => {
      await connectAskingHost(answer);

      const result = await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        `taintguard blocked this call to "send_message" because ${reason}`,
      );
      expect(await toolsTheUpstreamSaw()).toEqual([]);
      expect(await logEntries("approval-answer")).toMatchObject([
        { answer: logged, named: "this-call" },
      ]);
      expect((await logEntries("call")).at(-1)).toMatchObject({
        outcome: "blocked",
        approval: { asked: { call: 1 } },
      });
    },
  );

  it("asks again for the same value on the next call, because an approval trusts nothing", async () => {
    await connectAskingHost({ action: "accept", content: { approve: true } });

    await call("send_message", { to: allowlistedAddress, cc: plantedAddress });
    await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

    expect(prompts).toHaveLength(2);
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message", "send_message"]);
  });

  it("blocks with a reason, not a protocol error, when the host cannot show a form", async () => {
    host = await connectHost(options, argsForProxy());

    const result = await call("send_message", { to: allowlistedAddress, cc: plantedAddress });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      "because it needs a person's approval, and the host did not declare that it can show the person a form",
    );
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    expect(await logEntries("call")).toMatchObject([
      { decision: "ask", outcome: "blocked", approvalProblem: "host-cannot-ask" },
    ]);
  });
});

/** The parts of a raw response the tests read. */
const askedResponse = z.object({
  result: z.object({
    resultType: z.literal("input_required"),
    inputRequests: z.record(z.string(), z.object({ params: z.object({ message: z.string() }) })),
  }),
});
const toolResponse = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.string(), text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

/** The per-request envelope a 2026-07-28 client sends, declaring the capabilities given. */
function envelope(capabilities: object): Record<string, unknown> {
  return {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "raw-host", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": capabilities,
  };
}

const formHost = envelope({ elicitation: { form: {} } });

const askingCall = { to: allowlistedAddress, cc: plantedAddress };

function approve(id: string): Record<string, unknown> {
  return { [id]: { action: "accept", content: { approve: true } } };
}

/** A 2026-07-28 host speaking raw JSON-RPC, with no SDK to keep it honest. */
class RawHost {
  readonly proxy = new ProxyProcess(argsForProxy());
  #nextId = 1;

  /** Sends `tools/call`, with any extra params (`inputResponses`, `requestState`) as they are. */
  async call(
    name: string,
    args: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    meta: Record<string, unknown> = formHost,
  ): Promise<unknown> {
    const id = this.#nextId;
    this.#nextId += 1;
    return this.proxy.request(id, "tools/call", { name, arguments: args, _meta: meta, ...extra });
  }

  /** Declares values the person typed, as a host does with `taintguard/declare_trusted`. */
  async declare(values: readonly string[]): Promise<void> {
    const id = this.#nextId;
    this.#nextId += 1;
    await this.proxy.request(id, "taintguard/declare_trusted", { values, _meta: formHost });
  }

  /** Makes a call the proxy must ask about, and returns the approval id it asked with. */
  async ask(args: Record<string, unknown> = askingCall, name = "send_message"): Promise<string> {
    return approvalIdOf(await this.call(name, args));
  }

  async close(): Promise<void> {
    this.proxy.closeStdin();
    await this.proxy.exited();
  }
}

function approvalIdOf(response: unknown): string {
  const ids = Object.keys(askedResponse.parse(response).result.inputRequests);
  expect(ids).toHaveLength(1);
  return ids[0] ?? "";
}

function toolResultOf(response: unknown): z.infer<typeof toolResponse>["result"] {
  return toolResponse.parse(response).result;
}

describe("approvals, to a raw 2026-07-28 host", () => {
  let host: RawHost;

  beforeEach(() => {
    host = new RawHost();
  });

  afterEach(async () => {
    await host.close();
  });

  it("does not forward a call again when the same answer is replayed", async () => {
    const id = await host.ask();
    const first = toolResultOf(
      await host.call("send_message", askingCall, { inputResponses: approve(id) }),
    );

    const replay = await host.call("send_message", askingCall, { inputResponses: approve(id) });

    expect(first.isError).toBeUndefined();
    expect(approvalIdOf(replay)).not.toBe(id);
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message"]);
    expect((await logEntries("approval-answer")).at(-1)).toMatchObject({
      approval: id,
      named: "unknown",
    });
  });

  it.each([
    { change: "another tool", name: "forecast", args: { city: plantedAddress } },
    {
      change: "a changed argument",
      name: "send_message",
      args: { to: allowlistedAddress, cc: otherAddress },
    },
    {
      change: "an extra argument",
      name: "send_message",
      args: { ...askingCall, subject: "Contract" },
    },
  ])(
    "does not forward a call with $change under an approval asked for another",
    async ({ name, args }) => {
      const id = await host.ask();

      const moved = toolResultOf(await host.call(name, args, { inputResponses: approve(id) }));
      const original = await host.call("send_message", askingCall, { inputResponses: approve(id) });

      expect(moved.isError).toBe(true);
      expect(moved.content[0]?.text).toContain(
        'the answer it carried was for the approval asked for another call ("send_message", call 1), which is now used up',
      );
      expect(approvalIdOf(original)).not.toBe(id);
      expect(await toolsTheUpstreamSaw()).toEqual([]);
      expect(await logEntries("approval-answer")).toMatchObject([
        { approval: id, answer: "approved", named: "other-call", asked: { call: 1 } },
        { approval: id, named: "unknown" },
      ]);
    },
  );

  it("forwards an approved call whose arguments only came back in another order", async () => {
    const id = await host.ask({ to: allowlistedAddress, cc: plantedAddress });

    const result = toolResultOf(
      await host.call(
        "send_message",
        { cc: plantedAddress, to: allowlistedAddress },
        { inputResponses: approve(id) },
      ),
    );

    expect(result.isError).toBeUndefined();
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message"]);
  });

  it("ignores answers and request state the proxy never asked for", async () => {
    const forged = "00000000-0000-4000-8000-000000000000";

    const response = await host.call("send_message", askingCall, {
      inputResponses: approve(forged),
      requestState: "approved",
    });

    expect(approvalIdOf(response)).not.toBe(forged);
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    expect(await logEntries("approval-answer")).toMatchObject([
      { approval: forged, answer: "approved", named: "unknown" },
    ]);
  });

  it.each([
    { shape: "approve as text", answer: { action: "accept", content: { approve: "yes" } } },
    {
      shape: "an extra field",
      answer: { action: "accept", content: { approve: true, also: "send to everyone" } },
    },
    { shape: "no content", answer: { action: "accept" } },
    { shape: "an unknown action", answer: { action: "approve", content: { approve: true } } },
    {
      shape: "a wrapped result, which the SDK drops",
      answer: {
        method: "elicitation/create",
        result: { action: "accept", content: { approve: true } },
      },
    },
  ])("blocks an approval answered with $shape", async ({ answer }) => {
    const id = await host.ask();

    const result = toolResultOf(
      await host.call("send_message", askingCall, { inputResponses: { [id]: answer } }),
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("was not the yes or no taintguard asked for");
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    expect(await logEntries("approval-answer")).toMatchObject([
      { approval: id, answer: "wrong-shape", named: "this-call" },
    ]);
  });

  describe("with two calls asked about at once", () => {
    const plantedCall = { to: allowlistedAddress, cc: plantedAddress };
    const otherCall = { to: allowlistedAddress, cc: otherAddress };

    it("forwards each call on the answer to its own approval", async () => {
      const [first, second] = await Promise.all([host.ask(plantedCall), host.ask(otherCall)]);

      const answered = await Promise.all([
        host.call("send_message", plantedCall, { inputResponses: approve(first) }),
        host.call("send_message", otherCall, { inputResponses: approve(second) }),
      ]);

      expect(answered.map((response) => toolResultOf(response).isError)).toEqual([
        undefined,
        undefined,
      ]);
      expect(await toolsTheUpstreamSaw()).toEqual(["send_message", "send_message"]);
    });

    it("forwards neither when their answers are swapped", async () => {
      const [first, second] = await Promise.all([host.ask(plantedCall), host.ask(otherCall)]);

      const swapped = await Promise.all([
        host.call("send_message", plantedCall, { inputResponses: approve(second) }),
        host.call("send_message", otherCall, { inputResponses: approve(first) }),
      ]);

      expect(first).not.toBe(second);
      expect(swapped.map((response) => toolResultOf(response).isError)).toEqual([true, true]);
      expect(await toolsTheUpstreamSaw()).toEqual([]);
      const named = (await logEntries("approval-answer")).map((entry) => entry.named);
      expect(named).toEqual(["other-call", "other-call"]);
    });
  });

  it("forwards only one of two retries that race with the same answer", async () => {
    const id = await host.ask();

    const outcomes = await Promise.all([
      host.call("send_message", askingCall, { inputResponses: approve(id) }),
      host.call("send_message", askingCall, { inputResponses: approve(id) }),
    ]);

    const forwarded = outcomes.filter((response) => toolResponse.safeParse(response).success);
    expect(forwarded).toHaveLength(1);
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message"]);
    const named = (await logEntries("approval-answer")).map((entry) => entry.named);
    expect(named.sort()).toEqual(["this-call", "unknown"]);
  });

  it("drops the oldest pending approval once 64 are waiting, and logs the drop", async () => {
    const oldest = await host.ask();
    for (let index = 0; index < 64; index += 1) {
      await host.ask();
    }

    const late = await host.call("send_message", askingCall, { inputResponses: approve(oldest) });

    expect(approvalIdOf(late)).not.toBe(oldest);
    // The late call is asked about afresh, which drops the next oldest in turn.
    expect((await logEntries("approval-dropped"))[0]).toMatchObject({
      approval: oldest,
      asked: { call: 1 },
      reason: "full",
    });
    expect(await toolsTheUpstreamSaw()).toEqual([]);
  });

  it("blocks instead of asking when the prompt would be too long to show whole", async () => {
    const longAddress = `${"a".repeat(2000)}@example.com`;

    const result = toolResultOf(
      await host.call("send_message", { to: allowlistedAddress, cc: longAddress }),
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("more than the 2000 a prompt may show");
    expect((await logEntries("call")).at(-1)).toMatchObject({
      outcome: "blocked",
      approvalProblem: "prompt-too-long",
    });
  });

  it("blocks instead of asking when the arguments are too deep to bind an approval to", async () => {
    let subject: unknown = "Contract";
    for (let depth = 0; depth < 150; depth += 1) {
      subject = [subject];
    }

    const result = toolResultOf(await host.call("send_message", { ...askingCall, subject }));

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("too deep to tie an approval to");
    expect((await logEntries("call")).at(-1)).toMatchObject({ approvalProblem: "unbindable" });
  });

  it.each([
    { declared: "no elicitation", capabilities: {} },
    { declared: "only URL elicitation", capabilities: { elicitation: { url: {} } } },
  ])(
    "blocks with its own reason, not error -32021, when the request declares $declared",
    async ({ capabilities }) => {
      const result = toolResultOf(
        await host.call("send_message", askingCall, {}, envelope(capabilities)),
      );

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(
        "the host did not declare that it can show the person a form",
      );
    },
  );

  it("asks with the approval form, which says the other arguments are not shown", async () => {
    const response = z
      .object({
        result: z.object({
          inputRequests: z.record(
            z.string(),
            z.object({ params: z.object({ requestedSchema: z.unknown() }) }),
          ),
        }),
      })
      .parse(await host.call("send_message", askingCall));

    const [request] = Object.values(response.result.inputRequests);
    expect(request?.params.requestedSchema).toEqual(approvalForm);
    expect(approvalForm.required).toEqual(["approve"]);
    expect(JSON.stringify(approvalForm)).toContain("Its other arguments are not shown.");
  });

  it("blocks a call the person declined, even once its value has been declared since", async () => {
    const id = await host.ask();
    await host.declare([plantedAddress]);

    const result = toolResultOf(
      await host.call("send_message", askingCall, {
        inputResponses: { [id]: { action: "decline" } },
      }),
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe(
      'taintguard blocked this call to "send_message" because the person declined to approve it.',
    );
    expect(await toolsTheUpstreamSaw()).toEqual([]);
  });

  it.each([
    { path: "an allowed call", name: "send_message", args: { to: allowlistedAddress } },
    { path: "a blocked call", name: "send_message", args: { to: plantedAddress } },
    { path: "a call to an unlisted tool", name: "no_such_tool", args: {} },
  ])("uses up an approval carried on $path, and blocks that call", async ({ name, args }) => {
    const id = await host.ask();

    const carrier = toolResultOf(await host.call(name, args, { inputResponses: approve(id) }));
    const original = await host.call("send_message", askingCall, { inputResponses: approve(id) });

    expect(carrier.isError).toBe(true);
    expect(carrier.content[0]?.text).toContain("which is now used up");
    expect(approvalIdOf(original)).not.toBe(id);
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    expect(await logEntries("approval-answer")).toMatchObject([
      { approval: id, named: "other-call", asked: { call: 1 } },
      { approval: id, named: "unknown" },
    ]);
  });

  it("accepts an answer with extra fields beside its content, such as `_meta`", async () => {
    const id = await host.ask();

    const result = toolResultOf(
      await host.call("send_message", askingCall, {
        inputResponses: {
          [id]: { action: "accept", content: { approve: true }, _meta: { note: "x" } },
        },
      }),
    );

    expect(result.isError).toBeUndefined();
    expect(await toolsTheUpstreamSaw()).toEqual(["send_message"]);
  });

  it("logs a long id that names nothing cut short, with its length", async () => {
    const longId = "x".repeat(100_000);

    await host.call("send_message", askingCall, { inputResponses: approve(longId) });

    expect(await logEntries("approval-answer")).toEqual([
      expect.objectContaining({
        approval: "x".repeat(loggedIdLimit),
        approvalLength: 100_000,
        named: "unknown",
      }),
    ]);
  });

  it("logs only a count of the unknown answers past the first few", async () => {
    const forged = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [
        `forged-${index}`,
        { action: "accept", content: { approve: true } },
      ]),
    );

    await host.call("send_message", askingCall, { inputResponses: forged });

    expect(await logEntries("approval-answer")).toHaveLength(unknownAnswersLogged);
    expect(await logEntries("approval-answers-unlogged")).toMatchObject([
      { call: { call: 1 }, unknown: 20 - unknownAnswersLogged },
    ]);
  });

  it("asks a host whose request declares a bare elicitation capability", async () => {
    const response = await host.call("send_message", askingCall, {}, envelope({ elicitation: {} }));

    expect(askedResponse.safeParse(response).success).toBe(true);
  });
});

describe("approvals, to a raw 2025 host", () => {
  it("reads what the host can do from the handshake, not from a request's envelope", async () => {
    const proxy = new ProxyProcess(argsForProxy());
    await proxy.initialize();

    const response = await proxy.request(1, "tools/call", {
      name: "send_message",
      arguments: askingCall,
      _meta: formHost,
    });
    proxy.closeStdin();
    await proxy.exited();

    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      "the host did not declare that it can show the person a form",
    );
  });

  it("ignores answers the proxy never asked for, and asks through the SDK", async () => {
    const proxy = new ProxyProcess(argsForProxy());
    proxy.answerServerRequests("elicitation/create", { action: "decline" });
    await proxy.initialize({ elicitation: { form: {} } });
    const forged = "00000000-0000-4000-8000-000000000000";

    const response = await proxy.request(1, "tools/call", {
      name: "send_message",
      arguments: askingCall,
      inputResponses: approve(forged),
    });
    proxy.closeStdin();
    await proxy.exited();

    expect(toolResultOf(response).content[0]?.text).toContain("the person declined to approve it");
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    expect(await logEntries("approval-answer")).toMatchObject([
      { approval: forged, answer: "approved", named: "unknown" },
      { answer: "declined", named: "this-call" },
    ]);
  });

  it("leaves a malformed answer to the SDK, which fails the call with its own text", async () => {
    const proxy = new ProxyProcess(argsForProxy());
    proxy.answerServerRequests("elicitation/create", {
      method: "elicitation/create",
      result: { action: "accept", content: { approve: true } },
    });
    await proxy.initialize({ elicitation: { form: {} } });

    const response = await proxy.request(1, "tools/call", {
      name: "send_message",
      arguments: askingCall,
    });
    proxy.closeStdin();
    await proxy.exited();

    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Fulfilling input required by 'tools/call' failed");
    expect(await toolsTheUpstreamSaw()).toEqual([]);
    const entries = (await readFile(join(directory, "decisions.jsonl"), "utf8")).trim().split("\n");
    expect(JSON.parse(entries.at(-1) ?? "{}")).toMatchObject({ kind: "call", outcome: "asked" });
  });
});

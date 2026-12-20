import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Client, ClientOptions } from "@modelcontextprotocol/client";
import { ProtocolError, SERVER_INFO_META_KEY } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proxyIdentity } from "../../src/proxy/identity.ts";
import { mockUpstreamStartupLine } from "../fixtures/mock-upstream-values.ts";
import { connectHost, eras } from "../support/host.ts";
import { mockUpstream, ProxyProcess, proxyArgs } from "../support/proxy-process.ts";

const toolCalls = [
  { behaviour: "plain text content", name: "echo", arguments: { message: "hello from a test" } },
  { behaviour: "a tool error as `isError: true`", name: "fail", arguments: {} },
  { behaviour: "structured content", name: "forecast", arguments: { city: "Exampleton" } },
];

describe.each(eras)("the proxy, to a host on the $name protocol", ({ options }) => {
  let direct: Client;
  let proxied: Client;

  beforeAll(async () => {
    direct = await connect(options, [mockUpstream]);
    proxied = await connect(options, proxyArgs());
  });

  afterAll(async () => {
    await Promise.all([direct.close(), proxied.close()]);
  });

  it("lists every upstream tool unchanged, on one page, as checked at start-up", async () => {
    const expected = await direct.listTools();

    const page = await proxied.request({ method: "tools/list" });

    expect(page).toEqual(asSentByTheProxy(expected));
    expect(page.nextCursor).toBeUndefined();
    expect(page.tools.map((tool) => tool.name)).toEqual([
      "echo",
      "fail",
      "forecast",
      "reject",
      "crash",
      "read_inbox",
      "list_contacts",
      "send_message",
      "show_meta",
    ]);
  });

  it("refuses a cursor it never gave", async () => {
    const error = await rejectionOf(
      proxied.request({ method: "tools/list", params: { cursor: "2" } }),
    );

    expect(error.code).toBe(-32602);
  });

  it("passes on the upstream's instructions", () => {
    expect(proxied.getInstructions()).toBe(direct.getInstructions());
  });

  it.each(toolCalls)("returns $behaviour as the upstream sent it", async (call) => {
    const expected = await direct.callTool(call);

    const result = await proxied.callTool(call);

    expect(result).toEqual(asSentByTheProxy(expected));
  });

  it("passes on a protocol error from the upstream", async () => {
    const call = { name: "reject", arguments: {} };
    const expected = await rejectionOf(direct.callTool(call));

    const error = await rejectionOf(proxied.callTool(call));

    expect(error).toEqual(expected);
    expect(error.code).toBe(-32602);
  });
});

describe("the proxy process", () => {
  it("writes only protocol messages to stdout", async () => {
    const proxy = new ProxyProcess(proxyArgs());

    await proxy.initialize();
    await proxy.request(1, "tools/list");
    await proxy.request(2, "tools/call", { name: "echo", arguments: { message: "hi" } });
    proxy.closeStdin();
    const exit = await proxy.exited();

    expect(exit.stderr).toContain(mockUpstreamStartupLine);
    expect(proxy.stdoutLines).toHaveLength(3);
    for (const line of proxy.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
  });

  it("exits cleanly when the host closes stdin", async () => {
    const proxy = new ProxyProcess(proxyArgs());
    await proxy.initialize();

    proxy.closeStdin();

    const exit = await proxy.exited();
    expect(exit.code).toBe(0);
    expect(exit.stderr).not.toContain("taintguard:");
  });

  it("exits cleanly when its stdin is an empty file rather than a pipe", async () => {
    // `ignore` gives the process /dev/null, which ends at once and emits `end` but not `close`.
    const proxy = spawn(process.execPath, proxyArgs(), { stdio: ["ignore", "ignore", "ignore"] });

    const [code] = await once(proxy, "exit");

    expect(code).toBe(0);
  });

  it("exits with an error when the upstream server dies", async () => {
    const proxy = new ProxyProcess(proxyArgs());
    await proxy.initialize();

    proxy.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crash" } });

    const exit = await proxy.exited();
    expect(exit.code).toBe(1);
    expect(exit.stderr).toContain("The upstream server exited.");
  });
});

async function connect(options: ClientOptions, args: readonly string[]): Promise<Client> {
  return (await connectHost(options, args)).client;
}

async function rejectionOf(call: Promise<unknown>): Promise<{ code: unknown; message: unknown }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ProtocolError) {
      return { code: error.code, message: error.message };
    }
    throw error;
  }
  throw new Error("Expected the call to fail with a protocol error.");
}

// On the 2026-07-28 protocol every result names the server that sent it, and through the proxy
// that is taintguard. Everything else must be exactly what the upstream sent.
function asSentByTheProxy<Result extends { _meta?: Record<string, unknown> }>(
  upstreamResult: Result,
): Result {
  if (upstreamResult._meta?.[SERVER_INFO_META_KEY] === undefined) {
    return upstreamResult;
  }
  return {
    ...upstreamResult,
    _meta: { ...upstreamResult._meta, [SERVER_INFO_META_KEY]: proxyIdentity },
  };
}

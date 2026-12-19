import type { ClientOptions } from "@modelcontextprotocol/client";
import { Client, SERVER_INFO_META_KEY } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proxyIdentity } from "../../src/proxy/identity.ts";
import {
  mockUpstream,
  ProxyProcess,
  proxyArgsForMockUpstream,
  proxyEntry,
} from "../support/proxy-process.ts";

// Hosts may open either protocol era, so every pass-through behaviour is checked on both.
const eras: readonly { name: string; options: ClientOptions }[] = [
  { name: "2025 (initialize)", options: {} },
  { name: "2026-07-28", options: { versionNegotiation: { mode: { pin: "2026-07-28" } } } },
];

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
    proxied = await connect(options, proxyArgsForMockUpstream);
  });

  afterAll(async () => {
    await Promise.all([direct.close(), proxied.close()]);
  });

  it("lists every upstream tool unchanged, across pages", async () => {
    const expected = await direct.listTools();

    const listed = await proxied.listTools();

    expect(listed).toEqual(asSentByTheProxy(expected));
    expect(listed.tools.map((tool) => tool.name)).toEqual(["echo", "fail", "forecast", "crash"]);
  });

  it("passes on the upstream's instructions", () => {
    expect(proxied.getInstructions()).toBe(direct.getInstructions());
  });

  it.each(toolCalls)("returns $behaviour as the upstream sent it", async (call) => {
    const expected = await direct.callTool(call);

    const result = await proxied.callTool(call);

    expect(result).toEqual(asSentByTheProxy(expected));
  });
});

describe("the proxy process", () => {
  it("writes only protocol messages to stdout", async () => {
    const proxy = new ProxyProcess(proxyArgsForMockUpstream);

    await proxy.initialize();
    await proxy.request(1, "tools/list");
    await proxy.request(2, "tools/call", { name: "echo", arguments: { message: "hi" } });
    proxy.closeStdin();
    await proxy.exited();

    expect(proxy.stdoutLines).toHaveLength(3);
    for (const line of proxy.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
  });

  it("exits cleanly when the host closes stdin", async () => {
    const proxy = new ProxyProcess(proxyArgsForMockUpstream);
    await proxy.initialize();

    proxy.closeStdin();

    expect(await proxy.exited()).toEqual({ code: 0, stderr: "" });
  });

  it("exits with an error when the upstream server dies", async () => {
    const proxy = new ProxyProcess(proxyArgsForMockUpstream);
    await proxy.initialize();

    proxy.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crash" } });

    const exit = await proxy.exited();
    expect(exit.code).toBe(1);
    expect(exit.stderr).toContain("The upstream server exited.");
  });

  it.each([
    {
      problem: "no upstream command",
      args: [proxyEntry],
      code: 2,
      message: "Missing `--` before the upstream command.",
    },
    {
      problem: "an upstream command that cannot start",
      args: [proxyEntry, "--", "taintguard-test-no-such-command"],
      code: 1,
      message: "Could not start the upstream server `taintguard-test-no-such-command`.",
    },
  ])("stops at start-up on $problem, explaining why on stderr", async (startup) => {
    const proxy = new ProxyProcess(startup.args);

    const exit = await proxy.exited();

    expect(exit.code).toBe(startup.code);
    expect(exit.stderr).toContain(startup.message);
    expect(proxy.stdoutLines).toEqual([]);
  });
});

async function connect(options: ClientOptions, args: readonly string[]): Promise<Client> {
  const client = new Client({ name: "test-host", version: "1.0.0" }, options);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [...args] }));
  return client;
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

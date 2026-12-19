import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { UpstreamCommand } from "./command-line.ts";
import { proxyIdentity } from "./identity.ts";

/** The upstream server could not be started or did not complete the handshake. */
export class UpstreamStartError extends Error {
  constructor(command: string, cause: unknown) {
    super(`Could not start the upstream server \`${command}\`.`, { cause });
    this.name = "UpstreamStartError";
  }
}

/**
 * Starts the upstream server as a child process and completes the MCP handshake with it.
 *
 * The client uses the SDK's default 2025 `initialize` handshake rather than probing for the
 * 2026-07-28 revision: on stdio the probe starts a second copy of the upstream, and a server that
 * ignores the probe stalls start-up until it times out.
 */
export async function connectUpstream(upstream: UpstreamCommand): Promise<Client> {
  const client = new Client(proxyIdentity);
  const transport = new StdioClientTransport({
    command: upstream.command,
    args: [...upstream.args],
    // The host chose this environment for the server it configured, so the upstream gets all of
    // it, as it would without the proxy. The SDK's default passes on only a few variables.
    env: inheritedEnvironment(),
    // The upstream's log lines go to the proxy's stderr, never into the protocol on stdout. This is
    // also the SDK's default; it is spelt out because stdout must stay clean.
    stderr: "inherit",
  });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new UpstreamStartError(upstream.command, error);
  }
  return client;
}

function inheritedEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  return environment;
}

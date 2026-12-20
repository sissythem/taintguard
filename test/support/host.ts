// Connects an SDK client to a server process over stdio, as a host would, on either protocol era.
import type { ClientOptions } from "@modelcontextprotocol/client";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export interface ProtocolEra {
  readonly name: string;
  readonly options: ClientOptions;
}

/** Hosts may open either protocol era, so every proxy behaviour is checked on both. */
export const eras: readonly ProtocolEra[] = [
  { name: "2025 (initialize)", options: {} },
  { name: "2026-07-28", options: { versionNegotiation: { mode: { pin: "2026-07-28" } } } },
];

/** A connected host, and every error its connection reported, such as a line that is not JSON. */
export interface Host {
  readonly client: Client;
  readonly connectionErrors: Error[];
}

/** Starts `node <args>`, in `cwd` when given, and connects to it as a host. */
export async function connectHost(
  options: ClientOptions,
  args: readonly string[],
  cwd?: string,
): Promise<Host> {
  const client = new Client({ name: "test-host", version: "1.0.0" }, options);
  const connectionErrors: Error[] = [];
  client.onerror = (error) => connectionErrors.push(error);
  // The process's stderr (the mock's start-up line, the default decision log) would only clutter
  // the test output here.
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...args],
    ...(cwd === undefined ? {} : { cwd }),
    stderr: "ignore",
  });
  await client.connect(transport);
  return { client, connectionErrors };
}

// Starts the taintguard proxy: `node src/proxy/main.ts -- <upstream command> [arguments...]`.
//
// The host talks MCP to this process over stdin and stdout, and the proxy talks MCP to the
// upstream server it starts. stdout carries only protocol messages; everything else goes to
// stderr.
import type { Client } from "@modelcontextprotocol/client";
import type { StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { parseCommandLine, UsageError } from "./command-line.ts";
import { createPassThroughServer } from "./pass-through-server.ts";
import { connectUpstream, UpstreamStartError } from "./upstream.ts";

const exitCodes = { usage: 2, failure: 1 } as const;

try {
  await main();
} catch (error) {
  reportStartupFailure(error);
}

async function main(): Promise<void> {
  const upstreamCommand = parseCommandLine(process.argv.slice(2));
  const upstream = await connectUpstream(upstreamCommand);
  const downstream = serveStdio(() => createPassThroughServer(upstream));
  stopWhenEitherSideCloses(upstream, downstream);
}

/**
 * Ties the two connections' lifetimes together. When the host closes stdin, the proxy closes the
 * upstream and exits. When the upstream dies, the proxy exits with an error rather than serving
 * a host it can no longer answer.
 */
function stopWhenEitherSideCloses(upstream: Client, downstream: StdioServerHandle): void {
  let stopping = false;

  const stop = (): void => {
    stopping = true;
    Promise.all([upstream.close(), downstream.close()]).catch((error: unknown) => {
      writeError(`Could not shut down cleanly. ${describeCause(error)}`);
      process.exitCode = exitCodes.failure;
    });
  };

  process.stdin.once("close", stop);
  upstream.onclose = () => {
    if (stopping) {
      return;
    }
    writeError("The upstream server exited.");
    process.exitCode = exitCodes.failure;
    stop();
  };
}

function reportStartupFailure(error: unknown): void {
  if (error instanceof UsageError) {
    writeError(error.message);
    process.exitCode = exitCodes.usage;
    return;
  }
  if (error instanceof UpstreamStartError) {
    writeError(`${error.message} ${describeCause(error.cause)}`);
    process.exitCode = exitCodes.failure;
    return;
  }
  throw error;
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function writeError(message: string): void {
  process.stderr.write(`taintguard: ${message}\n`);
}

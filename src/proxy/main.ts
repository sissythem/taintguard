// Starts the taintguard proxy:
// `node src/proxy/main.ts --policy <file> [--decision-log <file>] -- <upstream command> [arguments...]`.
//
// The host talks MCP to this process over stdin and stdout, and the proxy talks MCP to the
// upstream server it starts. stdout carries only protocol messages; everything else goes to
// stderr, and the decision log goes to stderr or its file.
import { randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import type { StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { PolicyError } from "../policy/policy-error.ts";
import { readPolicyFile } from "../policy/policy-file.ts";
import { checkPolicyAgainstTools, RefusedToolListError } from "../policy/tool-check.ts";
import { parseCommandLine, UsageError } from "./command-line.ts";
import { DecisionLog, DecisionLogError, openLogDestination } from "./decision-log.ts";
import { Interceptor } from "./interceptor.ts";
import { createProxyServer } from "./proxy-server.ts";
import { listEveryTool, ToolListUnavailableError } from "./tool-list.ts";
import { connectUpstream, UpstreamStartError } from "./upstream.ts";

/**
 * 1: the proxy cannot start or keep running (the upstream fails, or the decision log cannot be
 * opened or written). 2: the command line is wrong. 3: the policy or the upstream's tool list is
 * refused, so there is nothing safe to serve.
 */
const exitCodes = { failure: 1, usage: 2, refused: 3 } as const;

/** Set once both sides are connected; until then a log failure only fails start-up. */
let stopProxy: ((code: number) => void) | undefined;
/** A failing log can fail again on every later line, and stderr's own error can repeat. */
let logHasFailed = false;

try {
  await main();
} catch (error) {
  reportStartupFailure(error);
}

async function main(): Promise<void> {
  const options = parseCommandLine(process.argv.slice(2));
  const log = new DecisionLog(
    openLogDestination(options.decisionLogFile, stopOnLogFailure),
    () => new Date(),
    stopOnLogFailure,
  );
  const policy = await readPolicyFile(options.policyFile);
  const upstream = await connectUpstream(options.upstream);
  const interceptor = await closeUpstreamIfThrows(upstream, async () => {
    const tools = await listEveryTool(upstream);
    const checked = checkPolicyAgainstTools(policy, tools, options.policyFile);
    return new Interceptor({
      checked,
      policyFile: options.policyFile,
      upstream,
      log,
      approvalSources: { now: Date.now, newId: randomUUID },
    });
  });
  const downstream = serveStdio(() => createProxyServer(interceptor, upstream.getInstructions()));
  stopWhenEitherSideCloses(upstream, downstream);
}

/** A start-up step that fails after the upstream started must not leave it running. */
async function closeUpstreamIfThrows<T>(upstream: Client, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    await upstream.close();
    throw error;
  }
}

/**
 * Ties the two connections' lifetimes together. When the host closes stdin, the proxy closes the
 * upstream and exits. When the upstream dies, the proxy exits with an error rather than serving
 * a host it can no longer answer.
 */
function stopWhenEitherSideCloses(upstream: Client, downstream: StdioServerHandle): void {
  let stopping = false;

  const stop = (code?: number): void => {
    if (code !== undefined) {
      process.exitCode = code;
    }
    if (stopping) {
      return;
    }
    stopping = true;
    Promise.all([upstream.close(), downstream.close()]).catch((error: unknown) => {
      writeError(`Could not shut down cleanly. ${describeCause(error)}`);
      process.exitCode = exitCodes.failure;
    });
  };

  stopProxy = stop;
  whenHostInputEnds(() => stop());
  upstream.onclose = () => {
    if (stopping) {
      return;
    }
    writeError("The upstream server exited.");
    stop(exitCodes.failure);
  };
}

/**
 * Calls `onEnd` once the host's input ends. A pipe emits `close` when the host closes it, but a
 * file, such as `/dev/null`, only emits `end`, and input that ended before this runs emits
 * neither again, so all three are checked, as the SDK's stdio transport does.
 */
function whenHostInputEnds(onEnd: () => void): void {
  const { stdin } = process;
  if (stdin.readableEnded || stdin.destroyed) {
    onEnd();
    return;
  }
  stdin.once("end", onEnd);
  stdin.once("close", onEnd);
}

/**
 * A decision that cannot be recorded must not be acted on: the call that hit the failure is not
 * forwarded, and the proxy stops rather than go on without a record.
 */
function stopOnLogFailure(error: DecisionLogError): void {
  if (logHasFailed) {
    return;
  }
  logHasFailed = true;
  writeError(withCause(error));
  if (stopProxy === undefined) {
    process.exitCode = exitCodes.failure;
    return;
  }
  stopProxy(exitCodes.failure);
}

function reportStartupFailure(error: unknown): void {
  if (error instanceof UsageError) {
    writeError(error.message);
    process.exitCode = exitCodes.usage;
    return;
  }
  if (error instanceof PolicyError || error instanceof RefusedToolListError) {
    writeError(error.message);
    process.exitCode = exitCodes.refused;
    return;
  }
  if (error instanceof DecisionLogError) {
    // A failed write was already reported when it happened; a file that would not open was not.
    if (!logHasFailed) {
      writeError(withCause(error));
    }
    process.exitCode = exitCodes.failure;
    return;
  }
  if (error instanceof UpstreamStartError || error instanceof ToolListUnavailableError) {
    writeError(withCause(error));
    process.exitCode = exitCodes.failure;
    return;
  }
  throw error;
}

/** An error's message, followed by its cause's when it has one. */
function withCause(error: Error): string {
  return error.cause === undefined
    ? error.message
    : `${error.message} ${describeCause(error.cause)}`;
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function writeError(message: string): void {
  process.stderr.write(`taintguard: ${message}\n`);
}

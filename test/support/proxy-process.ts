// Runs the proxy as a child process and speaks raw JSON-RPC to it, for tests that need what an
// SDK client hides: every byte on stdout, the stderr text and the exit code.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const proxyEntry = fileURLToPath(new URL("../../src/proxy/main.ts", import.meta.url));
export const mockUpstream = fileURLToPath(new URL("../fixtures/mock-upstream.ts", import.meta.url));
export const mockUpstreamPolicy = fileURLToPath(
  new URL("../fixtures/mock-upstream-policy.yaml", import.meta.url),
);

/** How a test starts the proxy in front of an upstream server. Each part has a default. */
export interface ProxyStart {
  /** The upstream server's script, run with Node; the mock upstream when left out. */
  readonly upstream?: string;
  /** The policy file; the mock upstream's own policy when left out. */
  readonly policy?: string;
  /** The decision log file; stderr when left out. */
  readonly decisionLog?: string;
  /** Options for the upstream itself, such as the mock upstream's `--add-tool`. */
  readonly upstreamOptions?: readonly string[];
}

/** The arguments that start the proxy in front of the upstream, the mock upstream by default. */
export function proxyArgs(start: ProxyStart = {}): string[] {
  const logOption = start.decisionLog === undefined ? [] : ["--decision-log", start.decisionLog];
  return [
    proxyEntry,
    "--policy",
    start.policy ?? mockUpstreamPolicy,
    ...logOption,
    "--",
    process.execPath,
    start.upstream ?? mockUpstream,
    ...(start.upstreamOptions ?? []),
  ];
}

export interface ProxyExit {
  readonly code: number | null;
  readonly stderr: string;
}

export class ProxyProcess {
  /** Every line the proxy wrote to stdout, in order. */
  readonly stdoutLines: string[] = [];
  private readonly child: ChildProcess;
  private readonly exit: Promise<ProxyExit>;
  private readonly pendingResponses = new Map<number, (response: unknown) => void>();
  private readonly serverRequestAnswers = new Map<string, unknown>();
  private stderr = "";

  constructor(args: readonly string[]) {
    this.child = spawn(process.execPath, [...args], { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      this.stderr += chunk;
    });
    if (this.child.stdout !== null) {
      createInterface({ input: this.child.stdout }).on("line", (line) => this.receive(line));
    }
    this.exit = once(this.child, "close").then(([code]) => ({
      code: typeof code === "number" ? code : null,
      stderr: this.stderr,
    }));
  }

  send(message: object): void {
    this.child.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  /** Sends a request and resolves with the parsed response once one with the same id arrives. */
  async request(id: number, method: string, params: object = {}): Promise<unknown> {
    return this.requestRaw(id, JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  }

  /**
   * Sends a request already written as one line of JSON, for a message `JSON.stringify` cannot
   * build, such as one nested too deeply for it. Resolves with the parsed response once one with
   * `id` arrives.
   */
  async requestRaw(id: number, line: string): Promise<unknown> {
    const answered = new Promise<unknown>((resolve) => this.pendingResponses.set(id, resolve));
    this.child.stdin?.write(`${line}\n`);
    return answered;
  }

  /**
   * Answers every request the proxy sends with `method` with `result`, as a host answers
   * `elicitation/create`.
   */
  answerServerRequests(method: string, result: unknown): void {
    this.serverRequestAnswers.set(method, result);
  }

  /** Completes the 2025 handshake, as a host does first, declaring `capabilities`. */
  async initialize(capabilities: object = {}): Promise<void> {
    await this.request(0, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities,
      clientInfo: { name: "test-host", version: "1.0.0" },
    });
    this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  closeStdin(): void {
    this.child.stdin?.end();
  }

  exited(): Promise<ProxyExit> {
    return this.exit;
  }

  // A line that is not JSON is only recorded: the tests that care assert on `stdoutLines`.
  private receive(line: string): void {
    this.stdoutLines.push(line);
    const message = parseJson(line);
    if (typeof message !== "object" || message === null || !("id" in message)) {
      return;
    }
    if ("method" in message) {
      this.answerServerRequest(message.id, message.method);
      return;
    }
    if (typeof message.id === "number") {
      this.pendingResponses.get(message.id)?.(message);
      this.pendingResponses.delete(message.id);
    }
  }

  private answerServerRequest(id: unknown, method: unknown): void {
    if (typeof method === "string" && this.serverRequestAnswers.has(method)) {
      this.send({ jsonrpc: "2.0", id, result: this.serverRequestAnswers.get(method) });
    }
  }
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

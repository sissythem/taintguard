// Runs the proxy as a child process and speaks raw JSON-RPC to it, for tests that need what an
// SDK client hides: every byte on stdout, the stderr text and the exit code.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const proxyEntry = fileURLToPath(new URL("../../src/proxy/main.ts", import.meta.url));
export const mockUpstream = fileURLToPath(new URL("../fixtures/mock-upstream.ts", import.meta.url));

/** The arguments that start the proxy in front of the mock upstream. */
export const proxyArgsForMockUpstream = [proxyEntry, "--", process.execPath, mockUpstream];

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

  /** Sends a request and resolves with the response that answers it. */
  async request(id: number, method: string, params: object = {}): Promise<unknown> {
    const answered = new Promise<unknown>((resolve) => this.pendingResponses.set(id, resolve));
    this.send({ jsonrpc: "2.0", id, method, params });
    return answered;
  }

  /** Completes the 2025 handshake, as a host does first. */
  async initialize(): Promise<void> {
    await this.request(0, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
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
    const id = responseId(message);
    if (typeof id === "number") {
      this.pendingResponses.get(id)?.(message);
      this.pendingResponses.delete(id);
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

function responseId(message: unknown): unknown {
  return typeof message === "object" && message !== null && "id" in message
    ? message.id
    : undefined;
}

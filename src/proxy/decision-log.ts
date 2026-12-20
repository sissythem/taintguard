// The decision log: one JSON line per decision, to stderr or a file, never to stdout, which carries
// the protocol. `design/decisions.md` ("the decision log") describes each line and why a failed
// write stops the proxy.
import { fstatSync, openSync, type Stats, statSync, writeSync } from "node:fs";
import type { ApprovalAnswer } from "../core/approval-verdict.ts";
import type { CallDecisionKind, CallFinding } from "../core/call-decision.ts";
import type { ToolCall } from "../core/label.ts";
import type { ApprovalClaim, DroppedApproval } from "../core/pending-approvals.ts";

/** An approval as the log names it: its id and the call it was asked for. */
export interface LoggedApproval {
  readonly id: string;
  readonly asked: ToolCall;
}

/**
 * Why a call that needs approval was blocked without asking: the host did not declare that it can
 * show a form, the arguments are too deep to bind an approval to, or the prompt would be too long
 * to show whole.
 */
export type ApprovalProblem = "host-cannot-ask" | "unbindable" | "prompt-too-long";

/** What one line of the log records. `kind` says which. */
export type DecisionLogEntry =
  | {
      readonly kind: "started";
      readonly policy: string;
      readonly tools: number;
      readonly allowlist: number;
    }
  | {
      readonly kind: "call";
      readonly call: ToolCall;
      readonly decision: CallDecisionKind;
      /**
       * `allowed`: the call is about to be sent upstream (the line is written first, so it says
       * nothing of whether the upstream answered). `blocked`: it was never sent. `asked`: the
       * person is being asked to approve it.
       */
      readonly outcome: "allowed" | "blocked" | "asked";
      /** What the model was told, for a blocked call. */
      readonly reason?: string;
      readonly findings: readonly CallFinding[];
      /**
       * The approval asked for this call, or the one whose answer allowed or blocked it. An
       * approved call names the call it was asked for, so the log traces it from ask to send.
       */
      readonly approval?: LoggedApproval;
      readonly approvalProblem?: ApprovalProblem;
    }
  | {
      readonly kind: "approval-answer";
      /** The call the answer arrived with. */
      readonly call: ToolCall;
      /**
       * The id the answer named. The client chose it, so it may name nothing; such an id is cut
       * to its first `loggedIdLimit` characters.
       */
      readonly approval: string;
      /** The full length of an id that was cut, in UTF-16 code units. */
      readonly approvalLength?: number;
      readonly answer: ApprovalAnswer;
      /** What the id named: see `ApprovalClaim`. */
      readonly named: ApprovalClaim["kind"];
      /** The call the named approval was asked for, when it names one. */
      readonly asked?: ToolCall;
    }
  | {
      readonly kind: "approval-answers-unlogged";
      /** The call the answers arrived with. */
      readonly call: ToolCall;
      /** How many more answers named nothing pending, beyond those logged one by one. */
      readonly unknown: number;
    }
  | {
      readonly kind: "approval-dropped";
      readonly approval: string;
      readonly asked: ToolCall;
      readonly reason: DroppedApproval["reason"];
    }
  | { readonly kind: "declaration"; readonly values: readonly string[] }
  | { readonly kind: "dropped-output"; readonly call: ToolCall; readonly characters: number }
  | {
      readonly kind: "trusted-output";
      readonly call: ToolCall;
      /** How many of the output's strings were recorded as trusted. */
      readonly recorded: number;
      /** Strings skipped because the call's own arguments held them. */
      readonly echoes: readonly string[];
      /** Why nothing was recorded, when the call's arguments could not be checked. */
      readonly problem?: string;
    };

/** The log could not be opened or written. The proxy stops rather than act without a record. */
export class DecisionLogError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "DecisionLogError";
  }
}

/** Writes one line, or throws. */
export type LineWriter = (line: string) => void;

/**
 * Writes each entry as one JSON line, with the time it was written. Each line is written before
 * `record` returns, so a decision is logged before the call it allows is forwarded. A write that
 * throws becomes a `DecisionLogError`, passed to `onFailure` and thrown, so the call is not acted
 * on and the caller can stop.
 */
export class DecisionLog {
  readonly #write: LineWriter;
  readonly #now: () => Date;
  readonly #onFailure: (error: DecisionLogError) => void;

  constructor(write: LineWriter, now: () => Date, onFailure: (error: DecisionLogError) => void) {
    this.#write = write;
    this.#now = now;
    this.#onFailure = onFailure;
  }

  record(entry: DecisionLogEntry): void {
    const line = `${JSON.stringify({ time: this.#now().toISOString(), ...entry })}\n`;
    try {
      this.#write(line);
    } catch (error) {
      const failure = new DecisionLogError("Could not write the decision log.", error);
      this.#onFailure(failure);
      throw failure;
    }
  }
}

/**
 * The writer for the log's destination: stderr when no file is named, or the named file opened for
 * appending. A new file is created readable and writable by its owner only (mode 0600), because
 * the log holds the values the person typed and text from tool outputs. It throws a
 * `DecisionLogError` when the file cannot be opened, so the proxy stops before it starts the
 * upstream. Writes to a file are synchronous and throw on failure. Node may write to stderr
 * asynchronously when it is a pipe, so a failure there arrives later, as an `error` event that
 * is passed to `onFailure`.
 */
export function openLogDestination(
  file: string | undefined,
  onFailure: (error: DecisionLogError) => void,
): LineWriter {
  if (file === undefined) {
    process.stderr.on("error", (error) =>
      onFailure(new DecisionLogError("Could not write the decision log.", error)),
    );
    return (line) => {
      process.stderr.write(line);
    };
  }
  const descriptor = openForAppending(file);
  return (line) => writeAll(descriptor, line);
}

function openForAppending(file: string): number {
  // Checked before opening as well as after: on Linux, opening `/dev/stdout` fails outright when
  // stdout is a socket, and the person should still learn why the path is refused.
  if (pathIsStdout(file)) {
    throw stdoutRefusal(file);
  }
  let descriptor: number;
  try {
    descriptor = openSync(file, "a", 0o600);
  } catch (error) {
    throw new DecisionLogError(`Could not open the decision log ${JSON.stringify(file)}.`, error);
  }
  if (isStdout(fstatSync(descriptor))) {
    throw stdoutRefusal(file);
  }
  return descriptor;
}

function stdoutRefusal(file: string): DecisionLogError {
  return new DecisionLogError(
    `The decision log ${JSON.stringify(file)} is the proxy's stdout, which carries only protocol messages.`,
    undefined,
  );
}

/**
 * Whether a path names stdout, following links such as `/dev/stdout`. A path that cannot be read
 * yet, such as a log file still to be created, does not.
 */
function pathIsStdout(file: string): boolean {
  let stats: Stats;
  try {
    stats = statSync(file);
  } catch {
    return false;
  }
  return isStdout(stats);
}

/** Whether a file is the same file as stdout, as `/dev/stdout` or `/dev/fd/1` would be. */
function isStdout(file: Stats): boolean {
  const stdout = fstatSync(1);
  return file.dev === stdout.dev && file.ino === stdout.ino;
}

/** `writeSync` may write part of its input, so it is called until every byte is written. */
function writeAll(descriptor: number, line: string): void {
  const bytes = Buffer.from(line, "utf8");
  let written = 0;
  while (written < bytes.length) {
    written += writeSync(descriptor, bytes, written);
  }
}

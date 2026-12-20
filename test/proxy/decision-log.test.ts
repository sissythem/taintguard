import { describe, expect, it } from "vitest";
import {
  DecisionLog,
  type DecisionLogError,
  openLogDestination,
} from "../../src/proxy/decision-log.ts";

const fixedTime = () => new Date("2026-12-19T12:00:00.000Z");

describe("DecisionLog", () => {
  it("writes each entry as one JSON line with the time first", () => {
    const lines: string[] = [];
    const log = new DecisionLog(
      (line) => lines.push(line),
      fixedTime,
      () => {},
    );

    log.record({ kind: "declaration", values: ["friend@example.org"] });

    expect(lines).toEqual([
      '{"time":"2026-12-19T12:00:00.000Z","kind":"declaration","values":["friend@example.org"]}\n',
    ]);
  });

  it("keeps a value with a newline on its one line", () => {
    const lines: string[] = [];
    const log = new DecisionLog(
      (line) => lines.push(line),
      fixedTime,
      () => {},
    );

    log.record({ kind: "declaration", values: ["line one\nline two"] });

    expect(lines[0]?.split("\n")).toHaveLength(2);
  });

  it("throws and reports a write that fails, so nothing is done without a record", () => {
    const failures: DecisionLogError[] = [];
    const log = new DecisionLog(
      () => {
        throw new Error("disk full");
      },
      fixedTime,
      (failure) => failures.push(failure),
    );

    expect(() => log.record({ kind: "declaration", values: ["x"] })).toThrow(
      "Could not write the decision log.",
    );
    expect(failures).toHaveLength(1);
  });
});

describe("openLogDestination", () => {
  it("reports an error on stderr, where a failed write arrives as an event", () => {
    const failures: DecisionLogError[] = [];
    const before = process.stderr.listeners("error");
    openLogDestination(undefined, (failure) => failures.push(failure));
    const added = process.stderr
      .listeners("error")
      .filter((listener) => !before.includes(listener));

    try {
      process.stderr.emit("error", new Error("EPIPE"));
    } finally {
      for (const listener of added) {
        process.stderr.off("error", listener);
      }
    }

    expect(failures).toHaveLength(1);
    expect(failures[0]?.cause).toEqual(new Error("EPIPE"));
  });
});

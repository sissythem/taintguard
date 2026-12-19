import type { z } from "zod";
import type { NonEmpty } from "../core/non-empty.ts";

/** Where a problem is inside the policy file: mapping keys and list indexes, outermost first. */
export type ProblemPath = readonly PropertyKey[];

/** One thing wrong with a policy, and what to do about it. */
export interface Problem {
  readonly path: ProblemPath;
  readonly message: string;
}

/**
 * The most problems a message lists. A file of a few thousand repeated mistakes would otherwise
 * print a line for each; the first ones are enough to start fixing.
 */
const listedProblemLimit = 20;

/**
 * A policy that cannot be used: the file cannot be read or parsed, it breaks the schema, or it
 * names a tool or argument the upstream server does not have. The proxy must not start with it.
 *
 * Its message lists each problem as `<file>: <path>: <what to fix>`, so one run shows them all
 * rather than one per attempt. `problems` keeps every one, however many the message lists.
 */
export class PolicyError extends Error {
  readonly file: string;
  readonly problems: NonEmpty<Problem>;

  constructor(file: string, problems: NonEmpty<Problem>, options?: ErrorOptions) {
    super(describeProblems(file, problems), options);
    this.name = "PolicyError";
    this.file = file;
    this.problems = problems;
  }
}

/** Turns a zod error into problems, keeping the message each schema gave. */
export function problemsFrom(error: z.ZodError): NonEmpty<Problem> {
  const [first, ...rest] = error.issues.map((issue) => ({
    path: issue.path,
    message: issue.message,
  }));
  if (first === undefined) {
    // zod only fails a parse with at least one issue; this keeps the type honest if it ever does not.
    return [{ path: [], message: "is not valid, but the schema gave no reason" }];
  }
  return [first, ...rest];
}

function describeProblems(file: string, problems: NonEmpty<Problem>): string {
  const lines = problems
    .slice(0, listedProblemLimit)
    .map((problem) => describeProblem(file, problem));
  const unlisted = problems.length - lines.length;
  if (unlisted > 0) {
    lines.push(`${file}: and ${unlisted} more problems`);
  }
  return lines.join("\n");
}

function describeProblem(file: string, problem: Problem): string {
  const where = formatPath(problem.path);
  return where === "" ? `${file}: ${problem.message}` : `${file}: ${where}: ${problem.message}`;
}

/** Writes a path the way the policy file reads: `sinks[0].whenUnproven`. */
function formatPath(path: ProblemPath): string {
  return path
    .map((key, index) => {
      if (typeof key === "number") {
        return `[${key}]`;
      }
      return index === 0 ? String(key) : `.${String(key)}`;
    })
    .join("");
}

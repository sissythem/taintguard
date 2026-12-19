// Checks a policy against the tools the upstream server lists. The tools come as the MCP SDK has
// already parsed them from `tools/list`, so they are typed data here and need no schema of their
// own (see "the pass-through forwards tools" in `design/decisions.md`).
import type { Tool } from "@modelcontextprotocol/client";
import type { Sink } from "../core/decision.ts";
import { isNonEmpty } from "../core/non-empty.ts";
import type { Policy } from "./policy.ts";
import { PolicyError, type Problem } from "./policy-error.ts";

declare const checkedAgainstTools: unique symbol;

/**
 * A policy whose every tool and argument the upstream server offers. Only
 * `checkPolicyAgainstTools` returns one, so code that needs a checked policy can say so in its
 * type, and a policy that skipped the check does not fit.
 */
export type CheckedPolicy = Policy & { readonly [checkedAgainstTools]: true };

/** The upstream lists two tools with one name, so a policy naming it could mean either. */
export class AmbiguousToolsError extends Error {
  readonly toolNames: readonly string[];

  constructor(toolNames: readonly string[]) {
    super(
      `The upstream server lists ${toolNames.map((name) => JSON.stringify(name)).join(", ")} more than once, so a policy cannot tell which tool it names.`,
    );
    this.name = "AmbiguousToolsError";
    this.toolNames = toolNames;
  }
}

/**
 * Checks that every tool and argument the policy names is one the upstream server offers, and
 * returns the policy as checked. `tools` is the `tools` of `tools/list` with every page merged.
 * A misspelt name would otherwise guard nothing: a sink on `send_mail.to` never matches a call
 * to `send_email`. It throws a `PolicyError` naming each unknown name, with `file` (the policy
 * file's path) in every message and the names the upstream does offer, or an
 * `AmbiguousToolsError` when the upstream lists a name twice.
 */
export function checkPolicyAgainstTools(
  policy: Policy,
  tools: readonly Tool[],
  file: string,
): CheckedPolicy {
  const argumentsByTool = argumentNamesByTool(tools);
  const problems = [
    ...unknownTools(policy.sources, "sources", argumentsByTool),
    ...unknownTools(policy.trustedTools, "trustedTools", argumentsByTool),
    ...policy.sinks.flatMap((sink, index) => sinkProblems(sink, index, argumentsByTool)),
  ];
  if (isNonEmpty(problems)) {
    throw new PolicyError(file, problems);
  }
  return policy as CheckedPolicy;
}

/**
 * Each tool's top-level argument names: the keys of its input schema's `properties`, none when it
 * has no `properties`. Arguments a tool takes without naming them there cannot be sinks.
 */
function argumentNamesByTool(tools: readonly Tool[]): ReadonlyMap<string, ReadonlySet<string>> {
  const argumentsByTool = new Map<string, ReadonlySet<string>>();
  const repeated = new Set<string>();
  for (const tool of tools) {
    if (argumentsByTool.has(tool.name)) {
      repeated.add(tool.name);
    }
    argumentsByTool.set(tool.name, new Set(Object.keys(tool.inputSchema.properties ?? {})));
  }
  if (repeated.size > 0) {
    throw new AmbiguousToolsError([...repeated]);
  }
  return argumentsByTool;
}

function unknownTools(
  names: readonly string[],
  list: string,
  argumentsByTool: ReadonlyMap<string, ReadonlySet<string>>,
): Problem[] {
  return names.flatMap((name, index) =>
    argumentsByTool.has(name) ? [] : [unknownTool(name, [list, index], argumentsByTool)],
  );
}

function sinkProblems(
  sink: Sink,
  index: number,
  argumentsByTool: ReadonlyMap<string, ReadonlySet<string>>,
): Problem[] {
  const argumentNames = argumentsByTool.get(sink.tool);
  if (argumentNames === undefined) {
    return [unknownTool(sink.tool, ["sinks", index, "tool"], argumentsByTool)];
  }
  if (argumentNames.has(sink.argument)) {
    return [];
  }
  return [
    {
      path: ["sinks", index, "argument"],
      message: `${JSON.stringify(sink.tool)} takes no argument ${JSON.stringify(sink.argument)}; it takes ${listNames(argumentNames)}`,
    },
  ];
}

function unknownTool(
  name: string,
  path: readonly (string | number)[],
  argumentsByTool: ReadonlyMap<string, ReadonlySet<string>>,
): Problem {
  return {
    path,
    message: `the upstream server has no tool ${JSON.stringify(name)}; it has ${listNames(argumentsByTool.keys())}`,
  };
}

/** Names from the upstream, quoted, so a name with a newline or a control character stays one line. */
function listNames(names: Iterable<string>): string {
  const sorted = [...names].sort();
  if (sorted.length === 0) {
    return "none";
  }
  return sorted.map((name) => JSON.stringify(name)).join(", ");
}

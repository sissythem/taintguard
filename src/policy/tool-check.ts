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
 * A policy and the tool list it was checked against, held together: every tool and argument the
 * policy names is in `tools`, no two tool names look alike, and no sink tool declares two
 * arguments that are equal ignoring case. Only `checkPolicyAgainstTools` returns one, so code that
 * needs a checked policy can say so in its type. A policy that skipped the check does not fit, and
 * neither does a policy paired with a tool list it was not checked against.
 */
export interface CheckedPolicy {
  readonly policy: Policy;
  /** The upstream's tools, every page merged, in the order it listed them. */
  readonly tools: readonly Tool[];
  /**
   * Each tool's top-level argument names: the keys of its input schema's `properties`, none when it
   * has no `properties`. Arguments a tool takes without naming them there cannot be sinks.
   */
  readonly declaredArguments: ReadonlyMap<string, ReadonlySet<string>>;
  readonly [checkedAgainstTools]: true;
}

/**
 * The tool names the MCP specification (2025-11-25 and 2026-07-28, "Tool Names") recommends:
 * 1 to 128 ASCII letters, digits, `_`, `-` and `.`. Outside that set, two names can look the same
 * and differ, so the proxy refuses them rather than guess which tool a policy means.
 */
const toolNameLengthLimit = 128;
const safeToolName = new RegExp(`^[A-Za-z0-9_.-]{1,${toolNameLengthLimit}}$`);

/** How many refused names a message lists, and how much of each, so a hostile list stays readable. */
const listedNameLimit = 10;
const listedNameLength = 64;

/**
 * Names from the upstream for a message: quoted, so a control character stays visible, and cut
 * short when there are many or they are long.
 */
function listUpstreamNames(names: readonly string[], separator = ", "): string {
  const listed = names
    .slice(0, listedNameLimit)
    .map((name) =>
      name.length > listedNameLength
        ? `${JSON.stringify(name.slice(0, listedNameLength))} (cut short)`
        : JSON.stringify(name),
    );
  const unlisted = names.length - listed.length;
  return unlisted > 0 ? `${listed.join(separator)} and ${unlisted} more` : listed.join(separator);
}

/**
 * The upstream's tool list cannot be checked safely, so the proxy must not start with it. The
 * fault is the server's, not the policy file's.
 */
export class RefusedToolListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefusedToolListError";
  }
}

/**
 * The upstream lists two tools whose names differ only in case, or one name twice, so a policy
 * naming one could be read as naming the other.
 */
export class AmbiguousToolsError extends RefusedToolListError {
  /** Each group of names that are equal ignoring case, as the upstream wrote them. */
  readonly toolNames: readonly (readonly string[])[];

  constructor(toolNames: readonly (readonly string[])[]) {
    super(
      `The upstream server lists tools whose names are equal ignoring case: ${toolNames.map((group) => listUpstreamNames(group, " and ")).join("; ")}. A policy could not tell which one it names.`,
    );
    this.name = "AmbiguousToolsError";
    this.toolNames = toolNames;
  }
}

/**
 * A tool with a sink declares two arguments whose names differ only in case, such as `to` and
 * `To`. The policy names one of them; the other is declared, so it is not blocked as undeclared,
 * yet it is not a sink either, and a model could send the address there instead.
 */
export class AmbiguousArgumentsError extends RefusedToolListError {
  readonly tool: string;
  readonly argumentNames: readonly (readonly string[])[];

  constructor(tool: string, argumentNames: readonly (readonly string[])[]) {
    super(
      `The upstream server's tool ${JSON.stringify(tool)}, which has a sink, declares arguments whose names are equal ignoring case: ${argumentNames.map((group) => listUpstreamNames(group, " and ")).join("; ")}. A sink on one would not guard the other.`,
    );
    this.name = "AmbiguousArgumentsError";
    this.tool = tool;
    this.argumentNames = argumentNames;
  }
}

/**
 * A tool with a sink declares an argument whose name uses characters outside the set the MCP
 * specification recommends for tool names, such as `tο` with a Greek `ο` beside `to`. The
 * specification sets no rule for argument names, so the proxy holds a sink tool's arguments to
 * the tool-name rule: otherwise a look-alike is declared, so not blocked as undeclared, yet is no
 * sink.
 */
export class UnsafeArgumentNamesError extends RefusedToolListError {
  readonly tool: string;
  readonly argumentNames: readonly string[];

  constructor(tool: string, argumentNames: readonly string[]) {
    super(
      `The upstream server's tool ${JSON.stringify(tool)}, which has a sink, declares arguments whose names are not 1 to ${toolNameLengthLimit} of the characters A-Z, a-z, 0-9, "_", "-" and ".": ${listUpstreamNames(argumentNames)}. Such a name can look like the sink's argument.`,
    );
    this.name = "UnsafeArgumentNamesError";
    this.tool = tool;
    this.argumentNames = argumentNames;
  }
}

/**
 * The upstream lists a tool whose name uses characters outside the set the MCP specification
 * recommends, or is empty or too long. Such a name can look like another one: `send_email` with a
 * zero-width space or a Cyrillic `е` is a different tool, with no sink.
 */
export class UnsafeToolNamesError extends RefusedToolListError {
  readonly toolNames: readonly string[];

  constructor(toolNames: readonly string[]) {
    super(
      `The upstream server lists tools whose names are not 1 to ${toolNameLengthLimit} of the characters A-Z, a-z, 0-9, "_", "-" and ".": ${listUpstreamNames(toolNames)}. Such a name can look like another tool's.`,
    );
    this.name = "UnsafeToolNamesError";
    this.toolNames = toolNames;
  }
}

/**
 * Checks that every tool and argument the policy names is one the upstream server offers, and
 * returns the policy as checked. `tools` is the `tools` of `tools/list` with every page merged.
 * A misspelt name would otherwise guard nothing: a sink on `send_mail.to` never matches a call
 * to `send_email`. It throws a `PolicyError` naming each unknown name, with `file` (the policy
 * file's path) in every message and the names the upstream does offer. Before that, it refuses
 * the tool list itself with a `RefusedToolListError`: an `UnsafeToolNamesError` for a name outside
 * the recommended characters, or an `AmbiguousToolsError` for two names equal ignoring case. So a
 * checked policy also means no tool beside a policy's tools can pass for one of them. Once the
 * policy's names are known to exist, it refuses a sink tool that declares an argument outside the
 * same characters, with an `UnsafeArgumentNamesError`, or two arguments equal ignoring case, with
 * an `AmbiguousArgumentsError`.
 */
export function checkPolicyAgainstTools(
  policy: Policy,
  tools: readonly Tool[],
  file: string,
): CheckedPolicy {
  rejectLookAlikeNames(tools);
  const argumentsByTool = argumentNamesByTool(tools);
  const problems = [
    ...unknownTools(policy.sources, "sources", argumentsByTool),
    ...unknownTools(policy.trustedTools, "trustedTools", argumentsByTool),
    ...policy.sinks.flatMap((sink, index) => sinkProblems(sink, index, argumentsByTool)),
  ];
  if (isNonEmpty(problems)) {
    throw new PolicyError(file, problems);
  }
  rejectLookAlikeSinkArguments(policy.sinks, argumentsByTool);
  // The brand has no value at run time; this function is the only place that asserts it.
  return { policy, tools, declaredArguments: argumentsByTool } as CheckedPolicy;
}

/**
 * Refuses names a person could mistake for another: any outside the recommended characters, then
 * any two equal ignoring case. The first check leaves only ASCII names, so lower case is exact for
 * the second.
 */
function rejectLookAlikeNames(tools: readonly Tool[]): void {
  const unsafe = tools.map((tool) => tool.name).filter((name) => !safeToolName.test(name));
  if (unsafe.length > 0) {
    throw new UnsafeToolNamesError(unsafe);
  }
  const namesByFoldedName = Map.groupBy(
    tools.map((tool) => tool.name),
    (name) => name.toLowerCase(),
  );
  const ambiguous = [...namesByFoldedName.values()].filter((names) => names.length > 1);
  if (ambiguous.length > 0) {
    throw new AmbiguousToolsError(ambiguous);
  }
}

/**
 * Refuses a tool with a sink whose declared arguments include a name outside the recommended
 * characters, then two names equal ignoring case, as `rejectLookAlikeNames` does for tools. Only
 * sink tools are checked: on a tool with no sink, no argument is guarded, so a twin hides nothing.
 */
function rejectLookAlikeSinkArguments(
  sinks: readonly Sink[],
  argumentsByTool: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  for (const tool of new Set(sinks.map((sink) => sink.tool))) {
    const names = [...(argumentsByTool.get(tool) ?? [])];
    const unsafe = names.filter((name) => !safeToolName.test(name));
    if (unsafe.length > 0) {
      throw new UnsafeArgumentNamesError(tool, unsafe);
    }
    const twins = [...Map.groupBy(names, (name) => name.toLowerCase()).values()].filter(
      (group) => group.length > 1,
    );
    if (twins.length > 0) {
      throw new AmbiguousArgumentsError(tool, twins);
    }
  }
}

/** Each tool's declared argument names (see `CheckedPolicy`). Names are known to be distinct. */
function argumentNamesByTool(tools: readonly Tool[]): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map(
    tools.map((tool) => [tool.name, new Set(Object.keys(tool.inputSchema.properties ?? {}))]),
  );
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

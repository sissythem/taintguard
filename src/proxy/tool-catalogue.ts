import type { Tool } from "@modelcontextprotocol/client";
import type { ToolGuard } from "../core/call-decision.ts";
import type { CheckedPolicy } from "../policy/tool-check.ts";

/**
 * What happens to a tool's output once a call to it returns. `source` output is recorded as
 * untrusted, so a block can say where a value came from; `trusted` output is split into strings
 * that may become trusted values; `unrecorded` output is untrusted and not kept.
 */
export type OutputHandling = "source" | "trusted" | "unrecorded";

/** One tool from the list checked at start-up, and what the policy says about it. */
export interface CatalogueEntry {
  readonly guard: ToolGuard;
  readonly output: OutputHandling;
}

/**
 * The upstream's tools as they were listed and checked at start-up, with the policy applied to
 * each. The proxy serves this list to the host and decides calls against it, so what the host sees
 * is what was checked: a tool the upstream adds later is neither shown nor callable.
 */
export class ToolCatalogue {
  /** The tools, in the order the upstream listed them. */
  readonly tools: readonly Tool[];
  readonly #entries: ReadonlyMap<string, CatalogueEntry>;

  /**
   * `policy` must have been checked against these same `tools`, which is why it is a
   * `CheckedPolicy`: the check also refused look-alike names, so exact lookups here are safe.
   */
  constructor(policy: CheckedPolicy, tools: readonly Tool[]) {
    this.tools = tools;
    this.#entries = new Map(tools.map((tool) => [tool.name, entryFor(policy, tool)]));
  }

  /** The entry for a tool, or `undefined` when the tool was not in the list checked at start-up. */
  entryFor(toolName: string): CatalogueEntry | undefined {
    return this.#entries.get(toolName);
  }
}

function entryFor(policy: CheckedPolicy, tool: Tool): CatalogueEntry {
  return {
    guard: {
      tool: tool.name,
      sinks: policy.sinks.filter((sink) => sink.tool === tool.name),
      declaredArguments: new Set(Object.keys(tool.inputSchema.properties ?? {})),
    },
    output: outputHandling(policy, tool.name),
  };
}

/** The policy refuses a tool that is both a source and trusted, so the order here decides nothing. */
function outputHandling(policy: CheckedPolicy, toolName: string): OutputHandling {
  if (policy.trustedTools.includes(toolName)) {
    return "trusted";
  }
  if (policy.sources.includes(toolName)) {
    return "source";
  }
  return "unrecorded";
}

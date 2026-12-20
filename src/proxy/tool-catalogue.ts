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
   * Built only from a `CheckedPolicy`, which holds the policy with the very tool list it was
   * checked against. The check also refused look-alike names, so exact lookups here are safe.
   */
  constructor(checked: CheckedPolicy) {
    this.tools = checked.tools;
    this.#entries = new Map(checked.tools.map((tool) => [tool.name, entryFor(checked, tool.name)]));
  }

  /** The entry for a tool, or `undefined` when the tool was not in the list checked at start-up. */
  entryFor(toolName: string): CatalogueEntry | undefined {
    return this.#entries.get(toolName);
  }
}

function entryFor(checked: CheckedPolicy, toolName: string): CatalogueEntry {
  return {
    guard: {
      tool: toolName,
      sinks: checked.policy.sinks.filter((sink) => sink.tool === toolName),
      declaredArguments: checked.declaredArguments.get(toolName) ?? new Set(),
    },
    output: outputHandling(checked, toolName),
  };
}

/** The policy refuses a tool that is both a source and trusted, so the order here decides nothing. */
function outputHandling(checked: CheckedPolicy, toolName: string): OutputHandling {
  if (checked.policy.trustedTools.includes(toolName)) {
    return "trusted";
  }
  if (checked.policy.sources.includes(toolName)) {
    return "source";
  }
  return "unrecorded";
}

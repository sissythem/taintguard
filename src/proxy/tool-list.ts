import type { Client, Tool } from "@modelcontextprotocol/client";
import { RefusedToolListError } from "../policy/tool-check.ts";

/**
 * The most `tools/list` pages read at start-up. A real server needs a handful; a hostile or broken
 * one could hand out a new cursor forever and hold the proxy at start-up without end.
 */
export const toolListPageLimit = 100;

/** The upstream's paging never ends, so its tool list cannot be checked. */
export class EndlessToolListError extends RefusedToolListError {
  constructor(problem: string) {
    super(`The upstream server's tool list ${problem}, so it cannot be checked.`);
    this.name = "EndlessToolListError";
  }
}

/**
 * Fetches every page of the upstream's `tools/list` and merges them, so a sink on a later page is
 * checked like one on the first. It sends each request itself, because `Client.listTools` caches
 * the list and checks results against output schemas, which a proxy leaves to the host. It throws
 * an `EndlessToolListError` when the upstream repeats a cursor or keeps paging past
 * `toolListPageLimit`.
 */
export async function listEveryTool(upstream: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  const cursorsSeen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 1; page <= toolListPageLimit; page += 1) {
    const result = await upstream.request({ method: "tools/list", params: { cursor } });
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (cursor === undefined) {
      return tools;
    }
    if (cursorsSeen.has(cursor)) {
      throw new EndlessToolListError("repeats a cursor it has already given");
    }
    cursorsSeen.add(cursor);
  }
  throw new EndlessToolListError(`goes on past ${toolListPageLimit} pages`);
}

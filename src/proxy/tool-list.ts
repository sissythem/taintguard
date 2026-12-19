import type { Client, Tool } from "@modelcontextprotocol/client";
import { describeError } from "../core/error-text.ts";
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
 * The upstream offers no tools, or answers `tools/list` with an error, so there is nothing to check
 * the policy against. Unlike a refused list, the fault may pass: the server is broken or the wrong
 * one, not unsafe.
 */
export class ToolListUnavailableError extends Error {
  constructor(problem: string) {
    super(`The upstream server's tool list could not be read: ${problem}.`);
    this.name = "ToolListUnavailableError";
  }
}

/**
 * Fetches every page of the upstream's `tools/list` and merges them, so a sink on a later page is
 * checked like one on the first. It sends each request itself, because `Client.listTools` caches
 * the list and checks results against output schemas, which a proxy leaves to the host. It throws
 * an `EndlessToolListError` when the upstream repeats a cursor or keeps paging past
 * `toolListPageLimit`, and a `ToolListUnavailableError` when the upstream declares no tools
 * capability or answers with an error.
 */
export async function listEveryTool(upstream: Client): Promise<Tool[]> {
  if (upstream.getServerCapabilities()?.tools === undefined) {
    throw new ToolListUnavailableError("it does not declare the tools capability");
  }
  try {
    return await readEveryPage(upstream);
  } catch (error) {
    if (error instanceof RefusedToolListError) {
      throw error;
    }
    throw new ToolListUnavailableError(describeError(error));
  }
}

async function readEveryPage(upstream: Client): Promise<Tool[]> {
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

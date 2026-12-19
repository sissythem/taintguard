import type { Client } from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";
import { proxyIdentity } from "./identity.ts";

/**
 * Builds the server the host talks to. It answers `tools/list` and `tools/call` by forwarding
 * each request to the upstream and returning the upstream's answer unchanged.
 *
 * It uses the low-level `Server` because the proxy owns dispatch: the tools are the upstream's,
 * not registered here. Both sides parse every message with the protocol's own schemas, so the
 * proxy adds no parsing of its own.
 */
export function createPassThroughServer(upstream: Client): Server {
  const server = new Server(proxyIdentity, {
    // `Server` never infers capabilities from its handlers, so the tools capability is declared.
    capabilities: { tools: {} },
    instructions: upstream.getInstructions(),
  });

  // `upstream.request` sends one request and returns the raw answer. The higher-level
  // `listTools` would merge every page and cache it, and `callTool` would check results against
  // the tool's output schema; a pass-through leaves both to the host.
  //
  // Only the protocol fields are forwarded. `_meta` belongs to the host's connection: a progress
  // token in it, for example, would ask the upstream for notifications the proxy does not relay.
  server.setRequestHandler("tools/list", (request, ctx) =>
    upstream.request(
      { method: "tools/list", params: { cursor: request.params?.cursor } },
      { signal: ctx.mcpReq.signal },
    ),
  );
  server.setRequestHandler("tools/call", (request, ctx) =>
    upstream.request(
      {
        method: "tools/call",
        params: { name: request.params.name, arguments: request.params.arguments },
      },
      { signal: ctx.mcpReq.signal },
    ),
  );

  return server;
}

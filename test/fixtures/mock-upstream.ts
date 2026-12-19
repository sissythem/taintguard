// A small stdio MCP server that stands in for a real upstream in the proxy tests. It covers what a
// pass-through must keep intact: plain text, a tool error, structured output with an output
// schema and annotations, a protocol error for an unknown tool, a tool list split over pages, and
// a line on stderr that must not reach the host's stdout.

import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { ProtocolError, ProtocolErrorCode, Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { mockUpstreamStartupLine } from "./mock-upstream-log.ts";

const tools: readonly Tool[] = [
  {
    name: "echo",
    description: "Returns the message it is given.",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string" } },
      required: ["message"],
    },
  },
  {
    name: "fail",
    description: "Always reports a tool error.",
    inputSchema: { type: "object" },
  },
  {
    name: "forecast",
    description: "Returns an invented forecast for a city.",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
    outputSchema: {
      type: "object",
      properties: { city: { type: "string" }, summary: { type: "string" } },
      required: ["city", "summary"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "crash",
    description:
      "Ends the server process, so a test can see how the proxy handles a dead upstream.",
    inputSchema: { type: "object" },
  },
];

// Small pages, so a client only sees every tool if the proxy forwards the cursor.
const pageSize = 2;

process.stderr.write(`${mockUpstreamStartupLine}\n`);

serveStdio(() => {
  const server = new Server(
    { name: "mock-upstream", version: "1.0.0" },
    { capabilities: { tools: {} }, instructions: "Invented tools for the taintguard tests." },
  );
  server.setRequestHandler("tools/list", (request) => listPage(request.params?.cursor));
  server.setRequestHandler("tools/call", (request) =>
    callTool(request.params.name, request.params.arguments ?? {}),
  );
  return server;
});

function listPage(cursor: string | undefined): { tools: Tool[]; nextCursor?: string } {
  const start = cursor === undefined ? 0 : Number(cursor);
  const end = start + pageSize;
  const page = tools.slice(start, end);
  return end < tools.length ? { tools: page, nextCursor: String(end) } : { tools: page };
}

function callTool(name: string, args: Record<string, unknown>): CallToolResult {
  switch (name) {
    case "echo":
      return { content: [{ type: "text", text: String(args.message) }] };
    case "fail":
      return { content: [{ type: "text", text: "The mock tool failed." }], isError: true };
    case "forecast": {
      const forecast = { city: String(args.city), summary: "Light rain, 14°C" };
      return {
        content: [{ type: "text", text: JSON.stringify(forecast) }],
        structuredContent: forecast,
      };
    }
    case "crash":
      process.exit(1);
      break;
    default:
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown tool: ${name}`);
  }
}

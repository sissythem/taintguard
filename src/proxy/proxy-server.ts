import { ProtocolError, ProtocolErrorCode, Server } from "@modelcontextprotocol/server";
import {
  hostCanAskPerson,
  inputRequiredOptions,
  readApprovalAnswers,
} from "./approval-requests.ts";
import {
  declareTrustedMethod,
  declareTrustedParams,
  declareTrustedResult,
} from "./declare-trusted.ts";
import { proxyIdentity } from "./identity.ts";
import type { Interceptor } from "./interceptor.ts";

/**
 * Builds the server the host talks to. `tools/list` answers from the tool list checked at
 * start-up, `tools/call` goes through the interceptor, with any approval answers it carries and
 * whether the host can be asked, and `taintguard/declare_trusted` records the values the host
 * declares.
 *
 * It uses the low-level `Server` because the proxy owns dispatch: the tools are the upstream's,
 * not registered here. The SDK parses each request with the protocol's own schemas before a
 * handler sees it, and the vendor method's params with `declareTrustedParams`.
 */
export function createProxyServer(
  interceptor: Interceptor,
  instructions: string | undefined,
): Server {
  const server = new Server(proxyIdentity, {
    // `Server` never infers capabilities from its handlers, so the tools capability is declared.
    capabilities: { tools: {} },
    instructions,
    inputRequired: inputRequiredOptions,
  });

  // The whole list is one page. The proxy hands out no cursor, so a cursor from the host is not
  // one it gave, and the specification asks for an invalid-params error.
  server.setRequestHandler("tools/list", (request) => {
    if (request.params?.cursor !== undefined) {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        "Unknown cursor: the tool list has one page.",
      );
    }
    return { tools: [...interceptor.catalogue.tools] };
  });
  server.setRequestHandler("tools/call", (request, ctx) =>
    interceptor.callTool(request.params.name, request.params.arguments ?? {}, {
      signal: ctx.mcpReq.signal,
      answers: readApprovalAnswers(ctx.mcpReq),
      hostCanAsk: hostCanAskPerson(server, ctx),
    }),
  );
  server.setRequestHandler(
    declareTrustedMethod,
    { params: declareTrustedParams, result: declareTrustedResult },
    (params) => {
      interceptor.declareTrusted(params.values);
      return {};
    },
  );

  return server;
}

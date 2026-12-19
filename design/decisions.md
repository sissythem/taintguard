# Decisions

Dated entries, newest at the bottom: what was chosen, why, and what it rules out.

## 2026-12-19: TypeScript on the v2 MCP SDK

**Chosen:** TypeScript, using the v2 MCP TypeScript SDK (`@modelcontextprotocol/server` and
`@modelcontextprotocol/client`, 2.6.0 at the time of writing).

**Why:** the official SDK is TypeScript-first, v2 is the stable line and supports both the
2025-era protocol and the 2026-07-28 spec, and the planned dashboard is React, so one language
covers the project.

**Rules out:** the v1 package (`@modelcontextprotocol/sdk`), which only gets fixes, and Go for
now. A Go port stays possible because the core has no MCP code in it.

## 2026-12-19: fail closed: allow only what is proven trusted

**Chosen:** a sink argument is allowed only when its value is proven trusted (declared by the
host, on the allowlist, or from a trusted tool). Otherwise the person is asked, or the call is
blocked.

**Alternatives:**

- _Detect taint by matching arguments against untrusted output, and allow everything else:_
  simple, but fails open. A model that rewrites the value gets past it. Matching is kept only to
  explain blocks in the log.
- _An LLM judge on every sink call:_ slow, costly, and can itself be injected. Ruled out as the
  check; may come later as an extra signal in the log.
- _Labelling everything after the first untrusted read as untrusted, with no approval path:_
  sound, but blocks most useful work.

**Trade-off:** safe against rewritten values, at the cost of more approval prompts when the host
does not declare what the person typed.

## 2026-12-19: two modes on one core

**Chosen:** a proxy mode for any MCP agent, and a runtime mode that owns the agent loop in the
CaMeL style (planner, interpreter, quarantined reader). Both use the same labels, policy and
decision log.

**Why:** the proxy is easy to adopt but cannot see inside the model; only owning the loop stops
injected text from changing which tools are called. Sharing the core keeps the two consistent.

**Rules out:** a separate policy model per mode, and building runtime mode on a hosted agent
service that runs the loop itself, since taintguard must sit inside the loop.

## 2026-12-19: a stdio proxy first

**Chosen:** the proxy runs as a local process. The agent starts it over stdio, and it starts the
upstream servers over stdio.

**Why:** most MCP hosts (Claude Code, Claude Desktop, IDEs) start local servers this way, so
taintguard drops in by changing one command in the host's configuration.

**Rules out, for now:** Streamable HTTP on either side, authentication and multiple users.

## 2026-12-19: approvals through MCP elicitation

**Chosen:** when a sink argument is not proven trusted and the policy allows approval, the proxy
asks the person through MCP elicitation (`ctx.mcpReq.elicitInput` in the v2 SDK). With no
elicitation support in the client, the call is blocked.

**Why:** elicitation is the protocol's own way for a server to ask the person something mid-call,
so no extra UI is needed.

The mechanism named here, `ctx.mcpReq.elicitInput`, is superseded by "approvals return an
`input_required` result" below.

## 2026-12-19: blocked calls return a tool error

**Chosen:** a blocked call returns a normal tool result with `isError: true` and a reason, not a
JSON-RPC protocol error.

**Why:** the model sees tool errors and can tell the person what happened; a protocol error looks
like a broken server and invites retries.

## 2026-12-19: design docs live in `design/`

**Chosen:** the overview and this decision log live in `design/`, beside `plans/`.

**Why:** `docs/` is kept for documentation of the project for its users, which may later be built
into a site. Design notes and decisions are for people changing taintguard, not using it.

**Rules out:** mixing design notes into the user documentation.

## 2026-12-19: the proxy runs from source with Node's type stripping

**Chosen:** the proxy runs as `node src/proxy/main.ts`, with no build step. `tsconfig.json` sets
`erasableSyntaxOnly`, so `tsc` rejects syntax that type stripping cannot run, and
`allowImportingTsExtensions` with `noEmit`, so relative imports name the `.ts` file Node loads.
`@types/node` is pinned to the Node 26 line in `engines` and named in `types`, because TypeScript 7
includes no `@types` packages by default.

**Why:** Node 26 runs TypeScript directly, so a build adds a step and a `dist/` that can drift from
the source.

**Rules out:** enums, namespaces and parameter properties, and publishing to npm as it stands. A
`tsc` build to `dist/` comes back if the proxy is published.

## 2026-12-19: protocol eras on each side of the proxy

**Chosen:** towards the host, `serveStdio` from `@modelcontextprotocol/server/stdio` serves both
eras: the 2025 `initialize` handshake and the 2026-07-28 `server/discover`. Towards the upstream,
the client uses the SDK's default, the 2025 `initialize` handshake, with no probe.

**Why:** hosts use either era (see the next entry), and `serveStdio` decides per connection from
the same server. For the upstream, the SDK's protocol versions guide warns against `mode: 'auto'`
for a process started per connection: on stdio the probe starts a second copy of the server, and
a server that ignores the probe stalls start-up until the timeout. The SDK's serving entries
answer `initialize` unless a server opts out with `legacy: 'reject'`.

**Rules out, for now:** upstream servers that serve only 2026-07-28 and refuse `initialize`.
Offering `mode: 'auto'` as an option would cover them.

Checked in the SDK's own docs (`modelcontextprotocol/typescript-sdk`, `docs/`):
`protocol-versions.md`, `serving/stdio.md`, `serving/legacy-clients.md`,
`advanced/low-level-server.md` and `testing.md`, against the installed 2.6.0 type declarations.

## 2026-12-19: Claude Code negotiates 2026-07-28 and supports elicitation

**Found:** Claude Code 2.1.352, run as `claude -p` with a throwaway stdio server that recorded each
line, opens with `server/discover` and protocol version `2026-07-28`. Its client capabilities
include `elicitation` with `form` and `url`, and `roots`. When the server answers that probe with
"method not found", Claude Code falls back to `initialize` with protocol version `2025-11-25`, and
again declares `elicitation` with `form` and `url`. In front of the taintguard proxy it stays on
2026-07-28 and lists and calls tools through it.

**Not checked:** Claude Desktop, IDE hosts and other clients. Whether Claude Code acts on an
`input_required` result is for piece 5 to test.

**So:** the proxy must work on both eras, and the tests cover both. Claude Code declares
elicitation on both eras; piece 5 tests whether it answers an `input_required` result.

To repeat the check, register a stdio server that appends each line it receives to a file, and run
`claude -p "<prompt>" --mcp-config <file> --strict-mcp-config`.

## 2026-12-19: approvals return an `input_required` result

**Chosen:** to ask the person, the proxy's `tools/call` handler returns `inputRequired(...)` with
an elicitation request. This replaces `ctx.mcpReq.elicitInput` from "approvals through MCP
elicitation" above; the decision to ask through elicitation, and to block when the client cannot
elicit, stands.

**Why:** the SDK's elicitation and `input_required` guides say `elicitInput` throws on a
2026-07-28 connection, which is the era Claude Code chooses. On a 2025-era connection the SDK's
legacy shim, on by default, sends the same request as `elicitation/create` and calls the handler
again with the answer. For a client that does not declare elicitation, the SDK rejects the call
with protocol error `-32021` before anything is sent. Piece 5 therefore checks the client's
capability first and blocks with `isError: true`, as decided.

**Rules out:** pushing requests to the client from inside a handler.

## 2026-12-19: the pass-through forwards tools, one request at a time

**Chosen:** the proxy's server side is the SDK's low-level `Server`, with handlers for `tools/list`
and `tools/call` that send each request to the upstream with `Client.request` and return the
answer unchanged. The SDK parses every message on both sides with the protocol's schemas, so the
proxy adds no schema of its own. The upstream gets the proxy's whole environment, as it would
from the host, and writes its stderr to the proxy's stderr.

**Why:** `McpServer.registerTool` expects tools defined in the proxy, and `Client.listTools` and
`Client.callTool` merge pages, cache and check results against output schemas. A pass-through
leaves that to the host.

**Rules out:** relaying anything but tools in this slice.

**Known gaps:**

- Resources, prompts, progress and `list_changed` notifications do not pass through.
- Requests from the upstream to the client (`elicitation/create`, `sampling/createMessage`,
  `roots/list`) and its `notifications/message` log lines are not relayed.
- The `_meta` of a request is not forwarded.
- A call to the upstream fails after the SDK's default 60-second timeout, even when the host would
  wait longer.
- A call in flight when the upstream dies gets no answer: the proxy exits, and the host sees the
  connection close.

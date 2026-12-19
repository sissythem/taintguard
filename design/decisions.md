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

## 2026-12-19: trust is exact; explanation is loose

**Chosen:** a value is proven trusted only when it equals a trusted value exactly, with no case
folding or Unicode normalisation. The matcher that explains blocks is loose. It removes invisible
characters (Unicode default-ignorable code points, such as the zero-width space and the soft
hyphen), then applies NFKC and lower case, to both the value and each stored untrusted output. It
then searches for the value as a substring of each output. Invisible characters go first, so one
placed between a letter and its accent cannot stop NFKC from joining them.

**Why:** a variant is a different string at the sink. `Friend@example.org` and
`friend@example.org` may reach different mailboxes, and a fullwidth or zero-width copy of a
trusted value was not what the person typed, so fail closed treats it as unproven. The explanation
should still name the source of a value the model rewrote, or the log would say "unknown origin"
for exactly the attack it exists to explain.

**Rules out:** hashing stored outputs (the core has no Web Crypto, and an exact hash would miss
the rewritten values the matcher is for), and fuzzy matching such as edit distance, which would
name sources that are not there.

## 2026-12-19: the provenance store caps untrusted outputs, not trusted values

**Chosen:** the store is given a limit on the total characters of untrusted output when it is
created. Each output is normalised for the matcher once, when it is recorded; the limit counts its
original length. Recording an output drops the oldest outputs until it fits, and returns the tool
call and size of each output it dropped, but not its text, so piece 5 can log the drop. An output
larger than the whole limit is not kept, and is returned as dropped. Trusted values are not
capped, and a value trusted twice keeps its first reason.

**Why:** dropping an untrusted output is safe, because it only explains a decision and never
grants trust. Dropping a trusted value would change decisions mid-session (a value allowed a minute
ago would start to ask), which is harder to explain than a longer explanation gap. Trusted values
come from the host's declarations, the policy's allowlist and trusted tools, and keeping only the
first reason stops a value returned on every call from growing the store.

**Rules out, for now:** a cap on trusted values. If piece 5 records whole trusted tool outputs and
they grow large, this is revisited.

## 2026-12-19: sink arguments are decided on each string inside them, keys included

**Chosen:** an object or array argument is walked, and each string inside it is labelled, object
keys included, since a key is a string that reaches the tool too. One unproven string decides the
argument, and the decision lists every unproven string with its path and whether it is a key or a
value, so an approval prompt shows all of them. Numbers, booleans and `null` are not checked, so
an argument with no strings at all is allowed. An empty string is a string like any other: it is
unproven unless it was declared, which is deliberate fail-closed behaviour.

Arguments arrive as parsed JSON, which is a finite tree. A value too deep to walk, or one that
contains itself, makes the walk throw, and a throw means "no decision": piece 5 must turn it into
a block and never swallow it.

**Why:** the plan names string leaves, and text is how untrusted data carries an address, a URL or
an instruction. An argument with no strings carries none of that.

**Rules out, for now:** checking numbers. A number can still be untrusted data (an amount or an
account number copied from an email), so a sink that takes one may need it later.

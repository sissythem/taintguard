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

- *Detect taint by matching arguments against untrusted output, and allow everything else:*
  simple, but fails open. A model that rewrites the value gets past it. Matching is kept only to
  explain blocks in the log.
- *An LLM judge on every sink call:* slow, costly, and can itself be injected. Ruled out as the
  check; may come later as an extra signal in the log.
- *Labelling everything after the first untrusted read as untrusted, with no approval path:*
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

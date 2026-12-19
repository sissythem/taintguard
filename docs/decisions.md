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

## 2026-12-19: a stdio proxy first

**Chosen:** the proxy runs as a local process. The agent starts it over stdio, and it starts the
upstream servers over stdio.

**Why:** most MCP hosts (Claude Code, Claude Desktop, IDEs) start local servers this way, so
taintguard drops in by changing one command in the host's configuration.

**Rules out, for now:** Streamable HTTP on either side, authentication and multiple users. They
come once the core is proven.

## 2026-12-19: value matching before full data-flow tracking

**Chosen:** detect taint by matching normalised sink arguments against stored untrusted output,
with trusted values declared by the host.

**Alternatives:**

- *An LLM judge on every sink call:* catches paraphrase, but is slow, costs money and can itself
  be injected. Ruled out as the main check; may come later as an extra signal.
- *The CaMeL planner and quarantined-reader split:* the strongest option, but it needs control of
  the agent loop, which a drop-in proxy does not have. Planned as a later mode.
- *Labelling everything after the first untrusted read as untrusted:* sound but blocks almost
  every useful workflow.

**Trade-off:** simple, fast, explainable and testable, but evaded by a model that rewrites the
value. The README states this gap.

## 2026-12-19: blocked calls return a tool error

**Chosen:** a blocked call returns a normal tool result with `isError: true` and a reason, not a
JSON-RPC protocol error.

**Why:** the model sees tool errors and can tell the user what happened; a protocol error looks
like a broken server and invites retries.

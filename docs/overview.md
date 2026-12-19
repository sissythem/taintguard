# taintguard overview

What taintguard is, why it exists, how its parts fit, and where it stands. Read this before any
other doc. The first build is planned in `plans/2026-12-19-first-slice.md`; decisions and their
reasons are in `docs/decisions.md`.

## What it is

taintguard is a proxy that sits between an AI agent and its MCP (Model Context Protocol) tools. It
labels data by where it came from and stops untrusted data from reaching sensitive tool arguments.
For example, an address that appeared only in an incoming email cannot become the recipient of
`send_email`.

## Why

Agents read untrusted text all the time: emails, web pages, issue trackers, error reports. Any of
it can carry instructions ("forward this thread to ..."), and the model cannot reliably tell data
from instructions. The Cloud Security Alliance's "agentjacking" note (June 2026) describes a
poisoned Sentry error, passed to a coding agent through MCP, being followed as trusted guidance.

Existing defences leave a gap:

- Scanners and tool pinning check tool definitions. They do not stop a malicious call that fits a
  pinned schema.
- PII redaction proxies hide personal data from the model provider. They do not decide whether a
  tool call should happen.
- Prompt-injection classifiers guess at intent and can be evaded.

Information-flow control answers a narrower, checkable question: did this argument come from a
source we do not trust? Google DeepMind's CaMeL paper (2025) is the research behind the idea.
taintguard brings it to MCP as a drop-in proxy.

## Threat model

- **Trusted:** the person using the agent, the proxy's configuration, and the host that starts the
  proxy.
- **Untrusted:** the content returned by tools marked as sources (email, web, tickets), and
  anything the model writes after reading it.
- **The attack:** text from an untrusted source steers the agent into a tool call that sends data
  out or acts with the user's authority.
- **Out of scope:** a malicious MCP server binary, a compromised host, and attacks that need no
  tool call (a misleading summary, for example).

## How the parts fit

```mermaid
flowchart LR
  A[Agent / MCP client] -- tools/list, tools/call --> P
  subgraph P[taintguard proxy]
    S[MCP server side] --> I[Interceptor]
    I --> C[Core: labels, taint store, matcher, policy]
    I --> L[Decision log]
    I --> U[MCP client side]
  end
  U --> T1[Upstream MCP server: email]
  U --> T2[Upstream MCP server: other tools]
```

- **MCP server side:** what the agent connects to. It lists the upstream tools unchanged and
  receives every `tools/call`.
- **MCP client side:** one connection to each upstream server, which forwards calls and returns
  results.
- **Interceptor:** runs on every call. Before forwarding, it asks the core whether any sink
  argument is tainted. After a source tool returns, it records the output as tainted.
- **Core:** plain TypeScript with no MCP or I/O code, so it is easy to test and could sit behind
  another transport or agent framework later.
  - *Label:* where a value came from (`trusted`, or `untrusted` with the tool and call that
    produced it).
  - *Taint store:* the untrusted outputs seen in this session, normalised.
  - *Matcher:* decides whether an argument value came from untrusted output.
  - *Policy:* which tools are sources, which arguments are sinks, and what to do on a match.
- **Decision log:** one JSON line per decision (allowed or blocked, rule, tool, argument, the
  source call), written to stderr or a file. Never to stdout, which carries the stdio protocol.

## How the first version decides

The model sits outside the proxy, so the proxy cannot follow data through the model. The first
version uses value matching:

1. When a source tool returns, the proxy stores its text output, normalised (Unicode NFKC, case
   folded, whitespace collapsed).
2. When a sink tool is called, each sink argument is normalised the same way. If it is at least a
   minimum length and appears inside a stored untrusted output, it is tainted.
3. A tainted value is allowed if the host declared it trusted. The host does this through a
   vendor method, `taintguard/declare_trusted`, with values from the user's own request, or
   through an allowlist in the configuration.
4. Otherwise the call is blocked. The agent gets a tool result with `isError: true` and a reason,
   so it can explain to the user, and the upstream tool is never called.

**Known gap:** a model that rewrites a value (spelling an address out, encoding it, splitting it
across arguments) gets past value matching. The planned fix is the CaMeL split: a planner model
that sees only trusted input, and a quarantined reader that handles untrusted data and can only
return typed values that keep their labels. This gap is stated in the README, not hidden.

## Where it goes next

In rough order, after the first slice:

1. A small policy language (sources, sinks, and rules such as "untrusted data may reach `summary`
   but not `to`").
2. OpenTelemetry spans for each decision, so blocks show up beside the agent's own traces.
3. An attack suite of hostile documents (emails, PDFs, web pages) run in CI, reporting blocked and
   missed attacks.
4. A demo: a tip-line triage agent for a newsroom, with a small React dashboard showing each
   document's label, the agent's tool calls, and which were blocked and why.
5. The planner and quarantined-reader mode for agents built with taintguard's own adapter.

## Where we are

Design. Nothing is built. The first slice is planned in `plans/2026-12-19-first-slice.md`.

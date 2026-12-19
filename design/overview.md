# taintguard overview

What taintguard is, why it exists, how its parts fit, and where it stands. Read this before any
other doc. Decisions and their reasons are in `design/decisions.md`; the first build is planned in
`plans/2026-12-19-first-slice.md`.

## What it is

taintguard stops untrusted data from steering an AI agent's tool calls. Every value carries a
label that says where it came from, and a policy says which labels may reach which tool
arguments. For example, an address that came only from an incoming email cannot become the
recipient of `send_email` unless the person approves it.

It has two modes that share one core:

- **Proxy mode:** a drop-in MCP (Model Context Protocol) proxy between any agent and its tools.
  Easy to adopt, but it cannot see inside the model, so it only allows what it can prove trusted.
- **Runtime mode:** taintguard runs the agent loop itself, in the way the CaMeL paper (Google
  DeepMind, 2025) describes. Untrusted text never reaches the model that decides what to do, so
  injected instructions cannot change which tools are called.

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
- Prompt-injection classifiers guess at intent, and a guess can be evaded.

taintguard does not guess. It fails closed: a value reaches a sensitive argument only when its
origin is known to be trusted, or when a person approves it.

## Threat model

- **Trusted:** the person using the agent, the policy, the host that starts taintguard, and tools
  the policy marks as trusted.
- **Untrusted:** output of tools marked as sources (email, web, tickets), and anything derived
  from it, including model output written after reading it.
- **The attack:** untrusted text steers the agent into a tool call that sends data out or acts
  with the person's authority.
- **Out of scope:** a malicious MCP server binary, a compromised host, and attacks that need no
  tool call (a misleading summary, for example).

## The core

Plain TypeScript with no MCP, model or I/O code, so both modes use it and it is easy to test.

- **Label:** where a value came from: `trusted`, with the reason, or `untrusted`, with the tool
  calls it came from, or an unknown origin when nothing explains it. A value built from several
  inputs takes the least trusted label.
- **Policy:** which tools are sources, which tool arguments are sinks, and what a sink accepts:
  trusted only, or untrusted with a person's approval. Unknown tools and arguments fail at start.
- **Provenance store:** the trusted values and the untrusted outputs seen in a session. Untrusted
  outputs are capped by size, oldest dropped first, and each drop is reported for the log.
- **Decision:** `allow`, `ask` or `block`, with the rule and the provenance behind it. An object or
  array argument is decided on each string inside it, and one unproven string decides the call.
- **Decision log:** one JSON line per decision, to stderr or a file. Never to stdout, which
  carries the stdio protocol.

## Proxy mode

```mermaid
flowchart LR
  A[Agent / MCP client] -- tools/list, tools/call --> S
  subgraph P[taintguard proxy]
    S[Server side] --> I[Interceptor]
    I --> C[Core]
    I --> U[Client side]
  end
  U --> T1[Upstream MCP server: email]
  U --> T2[Upstream MCP server: other tools]
```

The agent connects to the proxy's server side, which lists the upstream tools unchanged. On each
`tools/call` the interceptor asks the core for a decision on every sink argument:

1. **Allow** when the value is proven trusted: declared by the host from the person's own request
   (vendor method `taintguard/declare_trusted`), on the policy's allowlist, or returned by a tool
   the policy marks as trusted.
2. **Ask** when it is not proven trusted and the policy allows approval. The proxy puts the call
   in front of the person through MCP elicitation. Accept forwards the call; decline or cancel
   blocks it.
3. **Block** otherwise, or when the client does not support elicitation. The agent gets a tool
   result with `isError: true` and a reason, and the upstream tool is never called.

The proxy also stores untrusted outputs. Matching a blocked value against them does not decide
anything; it explains the block in the log ("this address appeared in the output of
`read_email`, call 3"). Trust needs an exact match, but the explanation does not: it ignores case,
compatibility forms such as fullwidth letters, and invisible characters, so a rewritten value is
still traced to its source.

Because the check is "prove trusted", a model that rewrites a value (spells an address out,
encodes it, splits it) gains nothing: the rewritten value is not trusted either. The cost is
friction, not safety: a host that does not declare trusted values causes more approval prompts.

## Runtime mode

```mermaid
flowchart LR
  U[Person's request] --> PL[Planner model]
  PL -- plan: a small program of tool calls --> IN[Interpreter]
  IN --> C[Core: labels and policy]
  IN --> T[Tools]
  T -- untrusted output --> QR[Quarantined reader model]
  QR -- typed values, labelled untrusted --> IN
```

- **Planner:** a model that sees only the person's request and the tool definitions, and writes
  the plan as a small restricted program of tool calls. It never reads untrusted text, so
  injected instructions cannot change the control flow.
- **Interpreter:** runs the plan, keeps a label on every value, and asks the core for a decision
  before each tool call.
- **Quarantined reader:** the only part that reads untrusted content. It cannot call tools, and
  it returns structured output that must match a schema (for example "the sender's address").
  Everything it returns is labelled untrusted.

taintguard has to own the loop for this to work, so runtime mode calls the model directly through
the Claude Messages API, with structured outputs for the reader. A hosted agent service that runs
the loop on its side would leave nothing to enforce.

## Known gaps

These are documented in the README as well as here.

- **Some tasks need untrusted data by their nature.** "Reply to whoever sent the latest email"
  takes the recipient from untrusted text, so it always needs approval. That is the intended
  behaviour, but it is friction.
- **The reader can be fooled into a wrong value that fits its schema**, such as the attacker's
  address returned as the sender. It stays labelled untrusted, so the sink policy still asks or
  blocks. The failure is safe, but the approval prompt shows a misleading value, so prompts must
  show the value's source.
- **Less flexible than a free-running agent.** A plan written up front cannot adapt the way a
  normal loop does, and the CaMeL paper reports lower task success than an unprotected agent.
- **Side channels.** Which branch a plan takes, or how many calls it makes, can leak small amounts
  of information.
- **Approval fatigue.** People who approve every prompt remove the protection. Prompts must be
  rare and specific: the tool, the argument, the value and where it came from.
- **Proxy mode depends on the host** to declare trusted values. Without that it stays safe but
  asks more often.

## Where it goes next

1. The first slice: the core and a fail-closed proxy (`plans/2026-12-19-first-slice.md`).
2. Runtime mode: planner, interpreter and quarantined reader, in its own plan.
3. A small policy language (for example "untrusted data may reach `summary` but not `to`").
4. OpenTelemetry spans for each decision, beside the agent's own traces.
5. An attack suite of hostile documents (emails, PDFs, web pages) run in CI for both modes,
   reporting blocked, asked and missed attacks.
6. A demo: a tip-line triage agent for a newsroom, with a small React dashboard showing labels,
   tool calls and decisions.

## Where we are

The proxy passes one upstream server's tools through unchanged, over stdio, to hosts on either
protocol era. The core (labels, provenance store, decisions and the matcher) is built and tested
on its own in `src/core/`, but the proxy does not use it yet: the policy and the interceptor come
next, in `plans/2026-12-19-first-slice.md`.

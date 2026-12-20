# taintguard overview

What taintguard is, why it exists, how its parts fit, and where it stands. Read this before any
other doc. Decisions and their reasons are in `design/decisions.md`. The first build (the core and
proxy mode) is in `plans/2026-12-19-first-slice.md`; runtime mode is planned in
`plans/2026-12-20-runtime-mode.md`.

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
- **Untrusted:** the output of every tool the policy does not mark as trusted (email, web,
  tickets), and anything derived from it, including model output written after reading it. Tools
  the policy names as sources are recorded so a block can say where a value came from.
- **The attack:** untrusted text steers the agent into a tool call that sends data out or acts
  with the person's authority.
- **Out of scope:** a malicious MCP server binary, a compromised host, and attacks that need no
  tool call (a misleading summary, for example).

## The core

Plain TypeScript with no MCP, model or I/O code, so both modes use it and it is easy to test.

- **Label:** where a value came from: `trusted`, with the reason, or `untrusted`, with the tool
  calls it came from, or an unknown origin when nothing explains it. A value built from several
  inputs takes the least trusted label.
- **Sink:** a tool argument the policy guards, and what it accepts when a value is not proven
  trusted: a person's approval (`ask`) or nothing (`block`).
- **Provenance store:** the trusted values and the untrusted outputs seen in a session. Untrusted
  outputs are capped by size, oldest dropped first, and each drop is reported for the log.
- **Decision:** `allow`, `ask` or `block`, with the rule and the provenance behind it. An object or
  array argument is decided on each string inside it, keys included, and one unproven string
  decides it.
- **Decision log:** one JSON line per decision, to stderr or a file. Never to stdout, which
  carries the stdio protocol.

## The policy

A YAML file that says which tool arguments are sinks and what each accepts, which tools are
trusted, which values are trusted everywhere, and which tools are sources, named so a block can
say where a value came from. It lives outside the core, in `src/policy/`, because reading it needs
a file, zod and a YAML parser; its sink entries are checked against the core's `Sink` type at
compile time, so the two cannot drift. Unknown keys, contradictions and unknown tools or arguments
fail at start. The format is in `docs/policy.md`.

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

The agent connects to the proxy's server side. At start-up the proxy reads the upstream's whole
tool list, checks the policy against it, and from then on serves that checked list unchanged. On
each `tools/call` the interceptor asks the core for a decision on every sink argument:

1. **Allow** when the value is proven trusted: declared by the host from the person's own request
   (vendor method `taintguard/declare_trusted`), on the policy's allowlist, or returned by a tool
   the policy marks as trusted.
2. **Ask** when it is not proven trusted and the policy allows approval. The proxy returns an
   `input_required` result holding one form elicitation that shows the tool, the argument, each
   unproven value and where it came from. The host asks the person and calls again with the
   answer. Only an explicit yes forwards the call; a refusal always blocks it. The proxy keeps
   each question it asked, bound to the exact tool and arguments, under an id no client can
   guess, and lets one answer use it once. It decides the call afresh on every retry, so a yes
   only settles a call that still needs approval. An approval covers that call alone: the value
   does not become trusted.
3. **Block** otherwise, or when the client cannot show a form, the arguments are too deep to tie
   an approval to, or the prompt would be too long to show every value whole. The agent gets a tool
   result with `isError: true` and a reason, and the upstream tool is never called. A call to a
   tool that was not in the checked list, or one that carries an argument a sink tool does not
   declare, is blocked the same way.

Every decision is written to the decision log, one JSON line each, on stderr or in a file, and so
is every question asked, answer received and question dropped. With a file, a call is logged
before it is sent or asked about, and a value before it is trusted; on stderr a failed
write is only noticed afterwards (see Known gaps).

The proxy also stores untrusted outputs. Matching a blocked value against them does not decide
anything; it explains the block in the log ("this address appeared in the output of
`read_email`, call 3"). Trust needs an exact match, but the explanation matches loosely, so a
rewritten value is still traced to its source (see "trust is exact; explanation is loose" in
`design/decisions.md`).

Because the check is "prove trusted", a model that rewrites a value (spells an address out,
encodes it, splits it) gains nothing: the rewritten value is not trusted either. The cost is
friction, not safety: a host that does not declare trusted values causes more approval prompts.

## Runtime mode

```mermaid
flowchart LR
  U[Person's request] --> PL[Planner model]
  A[Attached text] -- names only --> PL
  A -- untrusted text --> QR
  PL -- plan: a list of tool calls and reads --> IN[Interpreter]
  IN --> C[Core: labels and policy]
  IN --> T[Tools]
  T -- untrusted output --> QR[Quarantined reader model]
  QR -- typed values, labelled untrusted --> IN
```

- **Planner:** a model that sees only the person's request, the tool definitions and the names of
  any attachments, and writes
  the plan as a flat list of steps: tool calls, and reads that ask the reader for typed values.
  It never reads untrusted text, so injected instructions cannot change which tools are called.
  The plan has no loops or branches (see `design/decisions.md`).
- **Interpreter:** runs the plan, keeps a label on every value, and asks the core for a decision
  before each tool call.
- **Attachments:** text the person brings from elsewhere, such as a pasted email, goes in beside
  the request rather than inside it, so it never reaches the planner and what is read from it
  is untrusted.
- **Quarantined reader:** the only part that reads untrusted content. It cannot call tools, and
  it returns structured output that must match a schema (for example "the sender's address").
  Everything it returns is labelled untrusted.

taintguard has to own the loop for this to work, so runtime mode calls the model directly through
the Claude Messages API, with structured outputs for the reader. A hosted agent service that runs
the loop on its side would leave nothing to enforce.

## Known gaps

The README lists them too, more briefly.

- **Some tasks need untrusted data by their nature.** "Reply to whoever sent the latest email"
  takes the recipient from untrusted text, so it always needs approval. That is the intended
  behaviour, but it is friction.
- **The reader can be fooled into a wrong value that fits its schema**, such as the attacker's
  address returned as the sender. It stays labelled untrusted, so the sink policy still asks or
  blocks. The failure is safe, but the approval prompt shows a misleading value, so prompts must
  show the value's source.
- **Less flexible than a free-running agent.** A plan written up front cannot adapt the way a
  normal loop does, and the CaMeL paper reports lower task success than an unprotected agent.
- **Side channels.** Whether a run stops, and at which step, can leak small amounts of
  information about the untrusted data it read.
- **Approval fatigue.** People who approve every prompt remove the protection. Prompts must be
  rare and specific: the tool, the argument, the value and where it came from. Since an approval
  trusts nothing, the same value is asked about on every call that uses it.
- **A host can approve for the person.** The proxy sees only the answer, not who gave it. A host
  set to accept every elicitation, or one that fills the form itself, defeats the check. Claude
  Code's `Elicitation` hook can do that: its hooks docs say a hook can accept, decline or cancel
  a form with no dialog shown. Claude Code under `claude -p` cancels every elicitation, which
  fails closed. Its interactive form was checked on 2026-12-20: only an accept with
  `approve: true` sent the call (see `design/decisions.md`).
- **The person approves more than they see.** The prompt shows only the unproven values, to stay
  short, but the approval forwards every argument of the call, such as an email body. The prompt
  says the other arguments are not shown.
- **A host may cut what it shows.** Claude Code cuts each line of an elicitation form at the
  terminal's width, with "…". The prompt keeps its lines short and starts each value on its own
  line, so a cut falls on the words around a value, but a value wider than the host's window can
  still be cut, and the person approves a value they did not see whole. The approval is still bound
  to the exact value.
- **Some look-alikes are shown as they are.** A prompt escapes invisible and direction-changing
  characters, but letters from other scripts (a Cyrillic `а` for a Latin `a`), combining marks
  (an "é" written as "e" plus an accent), the braille blank U+2800 and U+FFFC are shown as they
  are, so two values can look the same. The approval is bound to the exact value, so it cannot be
  used for the other, but the person must read what they approve.
- **On the 2025 protocol the SDK owns the round trip.** If the host answers the SDK's
  `elicitation/create` with an error or a malformed answer, or the retries pass 8 rounds, the
  host gets the SDK's own error text, not the proxy's reason. The upstream is not called, but the
  log ends at `outcome: "asked"` and the question waits until it expires. The SDK offers no hook
  to see this. Its wait for an answer is also 10 minutes, but counts from when it sends the
  question and restarts on progress, so a late answer finds the question expired and the person
  is asked again.
- **Proxy mode depends on the host** to declare trusted values. Without that it stays safe but
  asks more often. Claude Code declares nothing, so behind it an address the person typed is
  asked about.
- **The policy names arguments a tool declares.** An argument a tool takes without declaring it
  in its input schema (`To` beside `to`, or any name its schema's `additionalProperties` allows)
  matches no sink. The proxy blocks any call to a sink tool that carries one, so a tool that
  expects undeclared arguments cannot be used with a sink.
- **A trusted tool that transforms its input launders it.** If a trusted tool's output repeats
  what it was sent, an untrusted value goes in and comes back trusted. The proxy skips any output
  value found in the call's own arguments, JSON inside them included, but a tool that changes the
  value first (its case, a prefix, an encoding) still launders it. The policy refuses a trusted
  tool that has a sink, but only the person can tell which other tools do this, so `trustedTools`
  must list only tools whose output they control.
- **Stored data launders across calls.** If the agent can call an unguarded tool that writes to
  what a trusted tool reads (`add_contact` beside a trusted `list_contacts`), an injected address
  goes in through the first and comes back trusted from the second. No code can see that link, so
  a tool belongs in `trustedTools` only when nothing the agent can call can write to what it
  returns, and every tool that can write there must be a sink.
- **The stderr log can be forged and is checked late.** The decision log defaults to stderr, which
  the upstream server shares, so a server can print lines that look like decisions, and a failed
  write there is noticed only after the call was sent. A `--decision-log` file has neither problem.
- **The tool list is checked once.** The proxy refuses look-alike tool names (characters outside
  those the specification recommends, or two names equal ignoring case), and a sink tool whose
  argument names break the same rules, and serves the list it checked at start-up. A tool the
  upstream adds or changes later is not offered, and the proxy does not relay `list_changed`, so a
  server whose tools change needs a restart.

## Where it goes next

1. The first slice: the core and a fail-closed proxy (`plans/2026-12-19-first-slice.md`).
2. Runtime mode: planner, interpreter and quarantined reader (`plans/2026-12-20-runtime-mode.md`).
3. A small policy language (for example "untrusted data may reach `summary` but not `to`").
4. OpenTelemetry spans for each decision, beside the agent's own traces.
5. An attack suite of hostile documents (emails, PDFs, web pages) run in CI for both modes,
   reporting blocked, asked and missed attacks.
6. A demo: a tip-line triage agent for a newsroom, with a small React dashboard showing labels,
   tool calls and decisions.

## Where we are

The first slice is built. The proxy checks one upstream server's tools against a policy at
start-up and decides every tool call, over stdio, for hosts on either protocol era. It allows
proven-trusted values, asks the person through form elicitation when the policy says to, blocks
the rest with a reason, and logs each decision. The README's quick start runs it under Claude Code
in front of an invented email server (`examples/email/`), and the scenario tests run the same
story. Runtime mode is next, planned in `plans/2026-12-20-runtime-mode.md`.

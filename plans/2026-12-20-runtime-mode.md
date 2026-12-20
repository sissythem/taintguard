# Plan: runtime mode

## Problem

Proxy mode cannot see inside the model. Once the agent has read an injected email, its next tool
call may already be the attacker's, and the proxy can only ask or block at the sink. Runtime mode
removes the cause: taintguard runs the loop itself, so the model that chooses the tool calls
never reads untrusted text. `design/overview.md` ("Runtime mode") gives the design; this plan
builds a first version of it.

## Goals

- A command that takes a person's request, has a planner model write a plan from the request and
  the tool definitions alone, and runs it against an MCP server.
- A quarantined reader that turns untrusted text into typed values, labelled untrusted.
- Every value carries its label; each tool call is decided by the same core and policy file as
  proxy mode.
- A value the person typed in the request reaches a sink without an approval prompt.
- Text the person brings from elsewhere (a pasted email, a saved web page) goes in as an
  attachment: only the reader sees it, and what it yields is labelled untrusted.
- Scenario tests on the example email server, with scripted models, run in CI.

## Not doing

Loops and branches, templates or lists and objects built in a plan, re-planning once a run has
started, several upstream servers, a chat over several requests, the attack suite (step 5 of
"Where it goes next").

## What exists today

- The core decides a call from a `ProvenanceStore` (`src/core/call-decision.ts:46`), which labels
  a string by looking it up (`src/core/provenance-store.ts:82`). Labels and their combining rule
  are in `src/core/label.ts:14` and `:51`.
- The approval prompt (`src/core/approval-prompt.ts:23`) and block reasons
  (`src/core/call-explanation.ts:26`) are written from a `CallDecision`; `showText`
  (`src/core/shown-text.ts:21`) escapes characters that could disguise a value.
- The proxy starts the upstream (`src/proxy/upstream.ts:21`), lists every tool
  (`src/proxy/tool-list.ts:39`), checks the policy against them (`src/policy/tool-check.ts:157`)
  and applies it per tool (`src/proxy/tool-catalogue.ts:23`). Results become text in
  `src/proxy/tool-result-text.ts:17`. The decision log is `src/proxy/decision-log.ts:111`.
- The example email server (`examples/email/`) has `read_email`, `list_contacts` (trusted) and
  `send_email`, whose `to` asks.

## Decisions taken

Dated entries in `design/decisions.md`:

- **A plan is a flat list of steps, not code.** CaMeL's planner writes restricted Python for an
  interpreter; a Python or JavaScript subset here would need a parser, and every construct is
  attack surface. Claude's structured outputs take no recursive schemas, so a flat list is
  constrained as it is written and parsed with zod. It rules out loops, branches and templates.
- **Labels travel with values.** The interpreter holds each value with its label, and the core
  decides on those labels rather than looking values up.
- **A literal is trusted only when the person's request contains it whole.** The request is
  trusted, like the person.
- **Text the person attaches is untrusted.** `--attach <file>` gives untrusted text a way in
  that skips the request: the planner sees each attachment's name and size, never its text.
- **A trusted tool's result is trusted only when every argument of its call was.**
- **No re-planning after the first tool call.** The planner retries up to 3 times on a plan the
  checker refuses, since that error holds only trusted text.
- **Both models use structured outputs** through `@anthropic-ai/sdk`, `claude-opus-5-5` by default.
- **Approvals are asked on the terminal.** No terminal means a block.

## Pieces

Each piece is one pull request that leaves `main` working.

### 1. Plan format and planner (riskiest, so first)

- **Changes:** `src/runtime/plan.ts`: the zod schema and `checkPlan`. A step is a `call` (tool,
  arguments) or a `read` (an earlier call's result or an attachment, a question, and named fields
  of type string, number, boolean or string list). An argument is a literal or a reference to a read's field; a
  call's raw result feeds only a read. The plan names the fields shown to the person.
  `checkPlan` refuses unknown tools, arguments and attachments, missing required arguments, a field of the
  wrong type, forward references and more than 20 steps. Only tools whose arguments are all
  strings, numbers or booleans are offered to the planner. `src/runtime/planner.ts`: a
  `Planner` interface and its Claude adapter. Add `@anthropic-ai/sdk`.
- **Done when:** tests cover a valid plan and each refusal, and the adapter (against a fake client)
  retries a refused plan and fails on a reply that does not parse. The pull request shows the plans
  the real model wrote for three requests to the example server.

### 2. Decisions on labelled values

- **Changes:** the core decides a call on arguments that carry their labels; the proxy builds them
  from the store, so equal strings with different labels can never stand in for each other. A
  `request` trust reason, an `attachment` untrusted origin (by name), and
  `labelLiteral(request, value)`.
- **Done when:** the proxy's tests pass unchanged, and core tests cover a literal in, partly in
  and not in the request, and a blank one.

### 3. Interpreter

- **Changes:** `src/runtime/interpreter.ts` runs a checked plan through `ToolRunner`, `Reader` and
  `Approver` interfaces. A call's result is untrusted from that call, or for a trusted tool takes
  its reason combined with its arguments' labels; a read's fields take its input's label, and a read of an attachment is untrusted from that
  attachment. A block,
  a refusal, a tool error or a reader without enough information ends the run. Limits on the text
  a read sends and the values it returns.
- **Done when:** tests with fakes show an allowed call, an ask (approved and declined), a block
  ending the run, a trusted tool fed an untrusted argument giving untrusted output, and an approval
  that trusts nothing afterwards.

### 4. Quarantined reader

- **Changes:** `src/runtime/reader.ts`, the Claude adapter for `Reader`: one request per read,
  with the text inside `<document>` tags and a schema built from the fields plus
  `enoughInformation`. It has no tools.
- **Done when:** adapter tests (fake client) cover an answer, not enough information, a reply that
  breaks the schema, and a refusal.

### 5. Command line, with scenario tests

- **Changes:** `node src/runtime/main.ts --policy <file> --request <text> [--attach <file>]...
  [--decision-log <file>] [--model <id>] -- <upstream command>`. Attachments are read as UTF-8
  text before the run starts, under the reader's size limit; a missing or unreadable file stops
  the run before the planner is called. It reuses the proxy's upstream, tool list, policy check
  and log, with `plan` and `read` log entries. Shown values and prompts go through `showText`.
  `test/scenario/runtime-email.test.ts` and `docs/runtime.md`.
- **Done when:** over stdio with scripted models: sending to an address the request typed is
  allowed unasked; replying to the sender asks, naming `read_email`; a fooled reader's
  `attacker@example.com` asks; an attached email whose text names `attacker@example.com` asks,
  and the prompt names the attachment; the planner's input holds no email or attachment text,
  and it is not called after the first step. Start-up refusals exit as the proxy's do.

### 6. README and a real run

- **Changes:** a README section with a run of the real model against the example server, and
  "Where we are" in `design/overview.md`.
- **Done when:** the README's commands work from a clean clone with a Claude API key.

## Edge cases and risks

- The reader can return the attacker's address as the sender. It stays untrusted, so the sink
  asks, and the prompt says it came from `read_email`.
- The request is trusted whole: "do not write to x@example.org" makes that address trusted if
  the planner uses it. Untrusted text pasted into the request instead of attached is trusted
  too; `--attach` is the safe way in, and `docs/runtime.md` and `--help` say to use it for
  anything the person did not write.
- Tool definitions reach the planner, so they are trusted as the request is. The list is checked
  once at start.
- A `trustedTools` entry must vouch for the tool's output, not only its safety: `read_email` called
  with a trusted id still returns an attacker's text.
- Whether a run stops, and where, can leak a little about untrusted data.

## How we know it works

`pnpm check` in CI with scripted models, and a run against the example email server with the
real model.

## Current state

| Piece                                | State   | PR  |
| ------------------------------------ | ------- | --- |
| 1. Plan format and planner           | planned |     |
| 2. Decisions on labelled values      | planned |     |
| 3. Interpreter                       | planned |     |
| 4. Quarantined reader                | planned |     |
| 5. Command line, with scenario tests | planned |     |
| 6. README and a real run             | planned |     |

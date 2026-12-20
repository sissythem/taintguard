# Plan: the first slice of taintguard

## Problem

An agent that reads untrusted text can be steered into a tool call that sends data out. The
design in `design/overview.md` stops that by allowing only values proven trusted to reach sensitive
tool arguments. Nothing is built yet. This slice builds the shared core and proxy mode; runtime
mode gets its own plan once the core exists.

## Goals

- A stdio MCP proxy that passes tools through unchanged.
- The core: labels, provenance store and decisions (`allow`, `ask`, `block`).
- A policy file with one source (`read_email`) and one sink (`send_email.to`).
- Sink arguments allowed only when proven trusted; otherwise an approval through MCP elicitation,
  or a block with `isError: true` when the client cannot elicit.
- A JSON-lines decision log that explains each block.
- Scenario tests: a planted email is blocked, the same address rewritten by the model is still
  blocked, and the address typed by the person is allowed.
- A repo that shows good practice from the first commit: one check command, CI, typed config,
  behaviour tests, and docs an agent can follow.

## Not doing

Runtime mode, a policy language, OpenTelemetry, HTTP transports, LLM checks, the dashboard,
publishing to npm.

## What exists today

Pieces 1 to 6: the tooling, the core in `src/core/`, the policy file's parser and tool check in
`src/policy/`, and the proxy in `src/proxy/`, which checks the policy against the upstream's tool
list at start-up, decides each call, asks the person through form elicitation when a sink says
`ask`, takes `taintguard/declare_trusted` and writes the decision log. Its tests run on both
protocol eras. An invented email server in `examples/email/` runs the scenario tests and the
README's quick start under Claude Code, and the user reference is in `docs/`. Accept, decline and
cancel were checked in an interactive Claude Code session, and the approval prompt is laid out
for a host that cuts long lines.

## Decisions taken

See `design/decisions.md`: TypeScript on the v2 MCP SDK, fail closed, two modes on one core, stdio
first, approvals through elicitation, blocked calls as tool errors. Tooling: pnpm, TypeScript with
`strict` and `noUncheckedIndexedAccess`, Biome, Vitest, zod at every boundary, and the Node LTS
version pinned in `engines`.

## Pieces

Each piece is one pull request that leaves `main` working.

### 1. Tooling

- **Changes:** `package.json`, `tsconfig.json`, Biome and Vitest config, `pnpm check` (format,
  lint, `tsc --noEmit`, tests), a job in `.github/workflows/ci.yml` running it and listed in
  the `CI success` job's `needs`, and an npm entry in `.github/dependabot.yml`. `AGENTS.md` (what
  the project is, the check command, each doc and when to read it) and a `CLAUDE.md` that only
  points to it.
- **Done when:** `pnpm check` passes locally and in CI on a trivial test.

### 2. Pass-through proxy (riskiest, so early)

- **Changes:** `src/proxy/` with a server side that lists and calls upstream tools through a
  client side. A mock upstream server in `test/fixtures/`.
- **Done when:** a test starts the proxy over stdio with the mock upstream, lists its tools and
  calls one, and gets the same results as calling the mock directly. Record which protocol era
  hosts negotiate, and whether they support elicitation, in `design/decisions.md`.

### 3. Core

- **Changes:** `src/core/` with no MCP or I/O imports: labels, label combining (least trusted
  wins), provenance store, decisions, and the matcher that explains blocks. Give `src/core/` its
  own `tsconfig.json` with `types: []`, so `tsc` rejects Node globals there, as Biome already does.
- **Done when:** unit tests cover trusted, untrusted and mixed values, case and Unicode variants,
  and every decision type.

### 4. Policy configuration

- **Changes:** a YAML file parsed with a zod schema into typed policy: sources, sinks, whether a
  sink accepts approval, trusted tools and the allowlist. Unknown tool or argument names fail at
  start-up. The schema's sink entry is checked at compile time against the core's `Sink` type
  (`z.toZod`), so they cannot drift.
- **Done when:** tests cover a valid file, a missing field and an unknown tool.

### 5a. Interceptor and decision log

- **Changes:** wire core and policy into the proxy. A required `--policy <file>` and an optional
  `--decision-log <file>` on the command line. Read the policy with `readPolicyFile`, fetch every
  page of the upstream's `tools/list` (with a limit on pages), and check the policy with
  `checkPolicyAgainstTools`, which also refuses look-alike tool names. Exit on a refused policy or
  tool list. Take the `CheckedPolicy` that check returns, which holds the policy with the tool
  list it was checked against, so an unchecked policy, or one paired with other tools, cannot
  reach the interceptor. Serve `tools/list` from the list checked at start-up, and block a
  call to any tool not in it. Record each allowlist value with `recordTrusted`. Decide each sink
  argument; turn a throw from `decideArgument` into a block; the strictest argument decision
  (`block`, then `ask`, then `allow`) decides the call. Block a call to a sink tool that carries an
  argument its input schema does not declare. Block with `isError: true` and a reason. Until 5b,
  an `ask` decision is blocked too, with a reason saying it needs a person's approval. Record
  source outputs; split a trusted tool's output into its strings before `recordTrusted`, because
  trust is an exact match on a whole value, and skip any string the call's own arguments hold.
  Implement `taintguard/declare_trusted`. Decision log, one JSON line per decision, to stderr or
  the file, including the `DroppedOutput` entries the provenance store reports.
- **Done when:** proxy-level tests on both protocol eras show allowed calls (allowlist, declared,
  trusted tool), blocked calls (`block` sink, `ask` sink pending 5b, unlisted tool, undeclared
  argument, an echoed value), and a log line for each; and start-up refusals with their exit codes.

### 5b. Approvals

- **Changes:** to ask, the `tools/call` handler returns an `input_required` result holding an
  elicitation request; the SDK sends it as `elicitation/create` to clients on the 2025 protocol.
  Bind each approval to the exact call it was asked for. The SDK's own declarations say
  `requestState` round-trips through the client and must be treated as attacker-controlled, and
  a client can send `inputResponses` the server never asked for (on either protocol era: the SDK
  reads them from any request's params). So
  pending approvals are kept in the proxy, bound to the exact tool and arguments, and used once;
  an answer to nothing pending is ignored. Block with `isError: true` when the client does not
  declare elicitation. The prompt shows the tool, the argument, each unproven value and where it
  came from. Claude Code answers an `input_required` result on both eras, and cancels every
  elicitation under `claude -p`; in an interactive session only an accept with `approve: true`
  sent the call (see the decisions log).
- **Done when:** proxy-level tests show ask (accepted and declined) on both protocol eras, block
  without elicitation support, an approval that cannot be replayed or moved to another call, and a
  log line for each.

### 6. Scenario, README and demo

- **Changes:** the example email server in `examples/email/` with a planted email, the scenario
  tests, a README with a quickstart from a clean clone, the Claude Code configuration to run it,
  and a "Known gaps" section matching `design/overview.md`.
- **Done when:** the quickstart works from a fresh clone, and the scenario tests pass in CI.

## Edge cases and risks

- A sink argument that is an object or array: decide on each string leaf; one untrusted leaf
  decides the whole call.
- Approval prompts must show the tool, argument, value and its source, or people approve blindly.
- Large tool outputs: cap the provenance store per session and log when the cap drops entries.
- stdout carries the protocol: any stray `console.log` breaks it. Lint rule against `console` in
  `src/` and `examples/`.
- The SDK's in-memory pairing only covers 2025-era connections; test over stdio as well.
- An argument a sink tool takes without declaring it (`To` beside `to`, or one its schema's
  `additionalProperties` allows) matches no sink. 5a blocks the call.
- A trusted tool that repeats its input in its output turns an untrusted value into a trusted
  one. The policy refuses a trusted tool with a sink, and 5a skips output strings the call's own
  arguments hold; a tool that transforms its input is still a gap, and the README warns about it.
- A hostile upstream can list lookalikes of a sink tool (`send_email` with a zero-width space, a
  Cyrillic `е`, `Send_Email`). 5a refuses such a tool list at start-up, and blocks calls to any
  tool not in the list it checked.
- `tools/list` is paged: 5a fetches every page, up to 100, and merges them before checking the
  policy, so a sink on a later page is found.

## How we know it works

`pnpm check` in CI, the scenario tests, and running the proxy under Claude Code against the
example email server in `examples/email/`.

## Current state

| Piece                            | State     | PR  |
| -------------------------------- | --------- | --- |
| 1. Tooling                       | done      | #4  |
| 2. Pass-through proxy            | done      | #7  |
| 3. Core                          | done      | #8  |
| 4. Policy configuration          | done      | #9  |
| 5a. Interceptor and decision log | done      | #10 |
| 5b. Approvals                    | done      | #11 |
| 6. Scenario, README and demo     | in review | #12 |

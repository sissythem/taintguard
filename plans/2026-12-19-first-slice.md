# Plan: the first slice of taintguard

## Problem

An agent that reads untrusted text can be steered into a tool call that sends data out. The
design in `docs/overview.md` stops that with a proxy that tracks where values came from. Nothing
is built yet.

## Goals

- A stdio MCP proxy that passes tools through unchanged.
- One source (`read_email`) and one sink (`send_email.to`) set in a configuration file.
- A blocked call returns `isError: true` with a reason; the upstream tool is never called.
- A JSON-lines decision log.
- A scenario test: a planted email is blocked; the same address given by the user is allowed.
- A repo that shows good practice from the first commit: one check command, CI, typed config,
  tests for behaviour, and docs an agent can follow.

## Not doing

Policy language, OpenTelemetry, HTTP transports, LLM checks, the dashboard, other frameworks,
publishing to npm.

## What exists today

`README.md`, `docs/overview.md`, `docs/decisions.md` and this plan. No code.

## Decisions taken

See `docs/decisions.md`: TypeScript on the v2 MCP SDK, stdio first, value matching, blocked calls
as tool errors. Tooling follows `docs/ways-of-working/typescript.md` once piece 1 copies it in:
pnpm, `strict` and `noUncheckedIndexedAccess`, Biome, Vitest, zod at the boundary, Node LTS pinned.

## Pieces

Each piece is one pull request that leaves `main` working.

### 1. Tooling and ways of working

- **Changes:** `package.json`, `tsconfig.json`, Biome and Vitest config, `pnpm check` (format,
  lint, `tsc --noEmit`, tests), a GitHub Actions workflow running it. `AGENTS.md`, a `CLAUDE.md`
  that only points to it, and `docs/ways-of-working/` adapted from the personal-brain notes:
  `writing.md` (from `writing-in-a-repo.md`), `software-design.md`, `testing.md`, `typescript.md`,
  `reviewing.md`, `planning-and-delivery.md`, `github-actions.md`, `observability.md`.
- **Done when:** `pnpm check` passes locally and in CI on a trivial test.

### 2. Pass-through proxy (riskiest, so early)

- **Changes:** `src/proxy/` with a server side that lists and calls upstream tools through a
  client side. A mock upstream server in `test/fixtures/`.
- **Done when:** a test starts the proxy over stdio with the mock upstream, lists its tools and
  calls one, and gets the same results as calling the mock directly. Check which protocol era
  hosts negotiate, and note it in `docs/decisions.md`.

### 3. Core: labels, taint store, matcher

- **Changes:** `src/core/` with no MCP or I/O imports. Normalisation, minimum match length,
  trusted declarations.
- **Done when:** unit tests cover matching, case and Unicode variants, short values ignored, and
  trusted values allowed.

### 4. Policy configuration

- **Changes:** a YAML file parsed with a zod schema into typed policy. Unknown tool or argument
  names fail at start-up with a clear error.
- **Done when:** tests cover a valid file, a missing field and an unknown tool.

### 5. Interceptor and decision log

- **Changes:** wire core and policy into the proxy: record source outputs, check sink arguments,
  block with `isError: true`. Implement `taintguard/declare_trusted`. Decision log to stderr or a
  file path.
- **Done when:** proxy-level tests show a block, an allow, and a log line for each.

### 6. Scenario, README and demo

- **Changes:** a mock email server with a planted email, the scenario tests, a README with a
  quickstart from a clean clone, the Claude Code configuration to run it, and a "Known gaps"
  section.
- **Done when:** the quickstart works from a fresh clone, and the scenario tests pass in CI.

## Edge cases and risks

- Common values (`yes`, a short id) would match everywhere: enforce a minimum length and test it.
- A sink argument that is an object or array: match each string leaf.
- Large tool outputs: cap the taint store per session and log when the cap drops entries.
- stdout carries the protocol: any stray `console.log` breaks it. Lint rule against `console` in
  `src/`.
- The SDK's in-memory pairing only covers 2025-era connections; test over stdio as well.

## How we know it works

`pnpm check` in CI, the scenario tests, and running the proxy under Claude Code against the mock
email server.

## Current state

| Piece | State | PR |
|---|---|---|
| 1. Tooling and ways of working | not started | |
| 2. Pass-through proxy | not started | |
| 3. Core | not started | |
| 4. Policy configuration | not started | |
| 5. Interceptor and decision log | not started | |
| 6. Scenario, README and demo | not started | |

# taintguard

taintguard stops untrusted data from steering an AI agent's tool calls. It sits between an agent
and its MCP (Model Context Protocol) tools as a proxy, labels every value with where it came from,
and lets a value reach a sensitive tool argument only when it is proven trusted or a person
approves it. It is written in TypeScript. Only the tooling exists so far.

## The check

```sh
pnpm check
```

It runs the Biome format and lint check, `tsc --noEmit` and the Vitest tests, in that order. CI
runs the same command on every pull request and every push to `main`. Run it before every commit.
`pnpm fix` applies Biome's formatting and safe lint fixes.

Setup from a clean clone needs Node 26 and the pnpm version in `package.json`, then
`pnpm install`.

## Docs, and when to read them

- `design/overview.md`: what taintguard is, the threat model, the core and the two modes. Read it
  first, before changing anything.
- `design/decisions.md`: decisions already taken and why. Read it before proposing a different
  approach, and add a dated entry at the bottom when you take a new decision.
- `plans/2026-12-19-first-slice.md`: the pieces of the current build, in order, with what "done"
  means for each. Read it before starting a piece.
- `README.md`: the project's front page, for people who use it.

## Project rules

Most of these are enforced by `pnpm check`; the rest are checked in review.

- **Strict TypeScript.** `strict` and `noUncheckedIndexedAccess` are on. No `any` (use `unknown`
  and narrow), no `@ts-ignore` (use `@ts-expect-error` with a reason), no non-null `!`.
- **Named exports only.** Config files that a tool requires to have a default export are the
  exception.
- **No `console` in `src/`.** The proxy speaks the MCP stdio protocol on stdout, so one stray
  `console.log` breaks every session. Output for people goes to stderr.
- **`src/core/` has no MCP, model or Node I/O imports** (`@modelcontextprotocol/*`,
  `@anthropic-ai/*`, `node:*`). Proxy mode and runtime mode both build on it, so it stays plain
  TypeScript over data.
- **Every promise is awaited or returned.** A floating promise loses its error.
- **Data from outside is parsed at the boundary** with a schema before the rest of the code uses
  it.
- **Tests are named for the behaviour** they check, and live under `test/`.
- **Conventional Commits** (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `ci:`).
- **One plan piece per pull request**, branched from an up-to-date `main`. Docs change in the same
  pull request as the behaviour they describe.

# taintguard

taintguard is an MCP (Model Context Protocol) proxy that stops untrusted data from reaching
sensitive tool arguments. Setup and status are in `README.md`.

## The check

```sh
pnpm check
```

Run it before every commit. CI runs it too, and the `CI success` job fails if it fails.

## Docs, and when to read them

- `design/overview.md`: the design, the threat model and the known gaps. Read it first.
- `design/decisions.md`: decisions already taken and why. Read it before proposing a different
  approach, and add a dated entry at the bottom when you take a new decision.
- `plans/`: one plan per build, each with its pieces in order and what "done" means for each.
  `plans/2026-12-20-runtime-mode.md` is the current one; `plans/2026-12-19-first-slice.md` built
  the core and the proxy. Read the current plan before starting a piece.
- `docs/`: the reference for people running taintguard: the command line, the policy file,
  approvals and the decision log.

## Upkeep

Dependabot bumps the GitHub Actions and the exact versions in `package.json`. It does not touch
these, so review them by hand:

- `engines.node` (CI reads it, and the README names Node 26) and the major version of
  `@types/node`, together: at each new Node long-term-support line.
- `packageManager` (the pnpm version): when pnpm releases a new major version, and at least
  quarterly.
- The `rhysd/actionlint` image tag and digest in `.github/workflows/ci.yml`: at least quarterly.

Dependabot does bump `zod`, but keep it at the version the MCP SDK packages depend on, so the
lockfile holds one copy: hold a `zod` bump until the SDK moves to it.

## Project rules

Each rule names what enforces it: `tsc`, a Biome rule, CI, or review.

- **A value's label is never guessed.** A label or decision looked up from a map may be missing,
  and that case must be handled, not passed on as `undefined`. (`tsc` with `strict` and
  `noUncheckedIndexedAccess`; Biome `noNonNullAssertion`)
- **No `any`.** Tool arguments arrive as untyped JSON, and an `any` would carry them past the
  checks that decide whether they may reach a sink. Use `unknown` and narrow it. (Biome
  `noExplicitAny`)
- **A suppressed type error uses `@ts-expect-error`**, so the suppression fails once the error is
  gone (Biome `noTsIgnore`), **and says why** on the same line (review).
- **No `console` in `src/` or `examples/`.** The proxy and the example server speak the stdio
  protocol on stdout, so one stray `console.log` corrupts the session. (Biome `noConsole`)
- **`src/core/` imports only its own modules**: no package (the MCP and model SDKs, zod, the YAML
  parser) and no Node module, **and uses no Node global** such as `process`, `Buffer`, `fetch` or
  the timers. Proxy mode and the later runtime mode share the core, so it stays plain TypeScript
  over data. Code that reads files or parses with a schema, such as `src/policy/`, sits outside it
  and depends on it, never the other way. (Biome `noRestrictedImports`, `useNodejsImportProtocol`
  and `noRestrictedGlobals`; `tsc` with `src/core/tsconfig.json`, which loads no `@types`, so a
  Node global there is an unknown name)
- **No dropped promises.** A promise nobody awaits would swallow a failed upstream tool call, and
  the agent would get no answer and no error. (Biome `noFloatingPromises`)
- **Named exports only**, so a search for a name finds every use. Config files that a tool needs
  as a default export are the exception. (Biome `noDefaultExport`)
- **MCP messages, tool results and the policy file are parsed with a schema** before the core
  sees them. They are untrusted input; the core trusts its types. (review)
- **Tests are named for the behaviour they prove**, such as "blocks an address that came only
  from an email", so a failure reads as the threat that got through. (review)
- **Only TypeScript that Node can run as it is.** The proxy runs from source with Node's type
  stripping and has no build step, so no enums, namespaces or parameter properties, and relative
  imports name the `.ts` file. (`tsc` with `erasableSyntaxOnly`, and Biome
  `useImportExtensions`)
- **Only the Node APIs of the Node version in `engines`.** `@types/node` has the same major
  version, and `tsconfig.json` names it in `types`. (`tsc`)
- **Conventional Commits** for commit messages and pull request titles. (review)
- **One plan piece per pull request**, branched from an up-to-date `main`, with the docs it makes
  wrong changed in the same pull request. (review)
- **Agents open pull requests; a person reviews and merges them.** Agents never merge and never
  turn on auto-merge. (review)

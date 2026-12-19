# taintguard

Data-flow control for AI agents: a proxy between an agent and its MCP tools that stops untrusted
data, such as text from an email or a web page, from reaching sensitive tool arguments.

**Status:** tooling only. Nothing works yet; see `design/overview.md` for the design and `plans/`
for the build.

## Development

You need Node 26 and pnpm (the version is in `package.json` under `packageManager`).

```sh
git clone https://github.com/sissythem/taintguard.git
cd taintguard
pnpm install
pnpm check
```

`pnpm check` runs the format and lint check, the type check and the tests. CI runs the same
command on every pull request. `AGENTS.md` lists the project's rules and docs.

## Licence

Copyright 2026 Sissy Themeli. Licensed under the Apache License, Version 2.0. See `LICENSE`.

# taintguard

Data-flow control for AI agents: a proxy between an agent and its MCP tools that stops untrusted
data, such as text from an email or a web page, from reaching sensitive tool arguments.

**Status:** a pass-through proxy. It forwards one MCP server's tools unchanged and does not check
anything yet. The core that will decide each call is built but not yet wired into the proxy. See `design/overview.md` for the design and `plans/` for the build.

## Development

You need Node 26 and pnpm (the version is in `package.json` under `packageManager`).

```sh
git clone https://github.com/sissythem/taintguard.git
cd taintguard
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs the format and lint check, the type check and the tests. CI runs the same
command on every pull request. `AGENTS.md` lists the project's rules and docs.

## Running the proxy

Install the dependencies first, as in Development above. The host then starts the proxy instead
of the MCP server, and the proxy starts the server. Everything after `--` is the server's own
command:

```sh
node /path/to/taintguard/src/proxy/main.ts -- <server command> [arguments...]
```

Node runs the TypeScript source directly, so there is no build step.

- stdout carries only MCP messages. The proxy's messages and the server's stderr go to stderr.
- The proxy exits when the host closes its stdin, and closes the server first.
- It exits with code 1 when the server cannot start or stops, and with code 2 when the command
  line has no `--` and server command.
- A server that starts but never answers the MCP handshake holds the proxy for 60 seconds before
  it gives up and exits with code 1.

## Licence

Copyright 2026 Sissy Themeli. Licensed under the Apache License, Version 2.0. See `LICENSE`.

# taintguard

Data-flow control for AI agents: a proxy between an agent and its MCP tools that stops untrusted
data, such as text from an email or a web page, from reaching sensitive tool arguments.

**Status:** a pass-through proxy. It forwards one MCP server's tools unchanged and checks nothing
yet, because the core that decides each call and the policy file are not wired in. See
`design/overview.md` for the design and `plans/` for the build.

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

## The policy file

The policy says which tool arguments untrusted text must not reach. The proxy does not read it
yet: the code that parses and checks it is in `src/policy/`, and the next piece of the plan passes
it to the proxy. An invented example for an email server:

```yaml
# Tools whose output is recorded, so a block can say where a value came from.
sources:
  - read_email

# Tool arguments that only proven-trusted values may reach.
sinks:
  - tool: send_email
    argument: to
    whenUnproven: ask # or block

# Tools whose output is trusted.
trustedTools:
  - list_contacts

# Values trusted at every sink.
allowlist:
  - friend@example.org
```

| Key            | Meaning                                                                                                                                                     | Required                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `sources`      | Tools whose output is recorded, so a blocked value can be traced back to the tool it came from. Output is untrusted whether or not its tool is listed here. | No; empty when left out |
| `sinks`        | Tool arguments to guard. `tool` and `argument` name a top-level argument; `whenUnproven` is `ask` (a person may approve) or `block`.                        | Yes, at least one       |
| `trustedTools` | Tools whose output is trusted, such as the person's own contacts. A tool cannot be both a source and trusted, and a tool with a sink cannot be trusted.     | No; empty when left out |
| `allowlist`    | Values allowed at every sink, matched exactly, such as the person's own address.                                                                            | No; empty when left out |

A value reaches a sink when the host declared it from the person's request, it is on the
allowlist, or a trusted tool returned it. Anything else is asked about or blocked, as the sink
says.

List a tool in `trustedTools` only when you control what it returns and it does not repeat what
it was sent. A trusted tool that echoes its input turns an untrusted value into a trusted one.

The file is refused, with each problem listed as `<file>: <where>: <what to fix>`, when:

- a key is unknown or misspelt, or a required one is missing;
- an entry is repeated, a tool is both a source and trusted, a trusted tool has a sink, or an
  allowlist value is blank;
- it names a tool or argument the upstream server does not list (checked once the server starts);
- it uses YAML anchors, aliases, tags or `%` directives, has a duplicate key, a key that is a list
  or a mapping, or more than one document, is not UTF-8, or is larger than 64 KiB.

Values are read as YAML 1.2, so `no` and `on` stay text. Quote a tool name or value that YAML would
read as a number, a boolean or empty, such as `"123"`, `"true"`, `"false"` or `"null"`.

## Licence

Copyright 2026 Sissy Themeli. Licensed under the Apache License, Version 2.0. See `LICENSE`.

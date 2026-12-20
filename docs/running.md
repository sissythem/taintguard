# Running the proxy

How to start the proxy, what it writes where, and how it exits. The [README](../README.md) has a
quick start in front of an example server.

Install the dependencies first, as in the README's quick start. The host then starts the proxy
instead of the MCP server, and the proxy starts the server. Everything after `--` is the server's
own command:

```sh
node /path/to/taintguard/src/proxy/main.ts --policy <file> [--decision-log <file>] -- <server command> [arguments...]
```

Node runs the TypeScript source directly, so there is no build step.

- `--policy <file>` is required: the proxy does not run without a policy. The file is described
  in [the policy file](policy.md).
- `--decision-log <file>` appends the decision log to a file. A new file is created readable by
  its owner only; an existing one keeps its mode. Without the option the log goes to stderr. Use
  a file wherever you rely on the log: see [the decision log](decision-log.md).
- stdout carries only MCP messages. The proxy's messages, the decision log and the server's stderr
  go to stderr.
- At start-up the proxy reads the server's whole tool list and checks the policy against it. It
  then offers the host that list, and only those tools can be called. A tool the server adds
  later is not offered until the proxy restarts.
- The proxy exits when the host closes its stdin, and closes the server first.
- A server that starts but never answers the MCP handshake holds the proxy for 60 seconds before
  it gives up and exits with code 1.

| Exit code | Meaning                                                                                                                                                                                                                                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | The server cannot start or stops, it offers no tools or its tool list fails, or the decision log cannot be opened or written.                                                                                                                                                                                                                 |
| 2         | The command line is wrong: `--policy` or the server command is missing, or an option is unknown, repeated or has no value.                                                                                                                                                                                                                    |
| 3         | The policy file is refused, or the server's tool list is: a tool name that is empty, longer than 128 characters or uses characters outside `A-Z a-z 0-9 _ - .`; two tool names equal ignoring case; a tool with a sink that declares an argument name outside those characters, or two equal ignoring case; or a list that pages without end. |

## Blocked calls

A blocked call never reaches the server. The agent gets a tool result with `isError: true` that
says why, for example:

```text
taintguard blocked this call to "send_email": the argument "to" holds "attacker@example.com", which is not proven trusted; it appeared in the output of "read_email" (call 2).
```

A call is also blocked when the tool was not in the list checked at start-up, or when a tool with
a sink is sent an argument its input schema does not declare.

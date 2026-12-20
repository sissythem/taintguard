# taintguard

Data-flow control for AI agents: a proxy between an agent and its MCP tools that stops untrusted
data, such as text from an email or a web page, from reaching sensitive tool arguments.

**Status:** the proxy checks one MCP server's tool calls against a policy file. It allows a value
at a sink only when it is proven trusted, asks the person when the policy says to, blocks the
rest with a reason, and logs each decision. See `design/overview.md` for the design and `plans/`
for the build.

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
node /path/to/taintguard/src/proxy/main.ts --policy <file> [--decision-log <file>] -- <server command> [arguments...]
```

Node runs the TypeScript source directly, so there is no build step.

- `--policy <file>` is required: the proxy does not run without a policy. The file is described
  in "The policy file" below.
- `--decision-log <file>` appends the decision log to a file. A new file is created readable by
  its owner only; an existing one keeps its mode. Without the option the log goes to stderr. Use
  a file wherever you rely on the log: see "The decision log" below.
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

### Blocked calls

A blocked call never reaches the server. The agent gets a tool result with `isError: true` that
says why, for example:

```text
taintguard blocked this call to "send_email": the argument "to" holds "attacker@example.com", which is not proven trusted; it appeared in the output of "read_email" (call 2).
```

A call is also blocked when the tool was not in the list checked at start-up, or when a tool with
a sink is sent an argument its input schema does not declare.

### Approvals

When a sink says `ask`, the proxy asks the person instead of blocking. The host shows a form
(MCP form elicitation) with the message and one yes-or-no field, "Approve this call", whose
description reads "Yes sends this one call with the values above. Its other arguments are not
shown. No blocks it.":

```text
taintguard: a call to "send_email" needs your approval.
- The argument "to" holds "attacker@example.com"; it came from the output of "read_email".
Approve only if you meant this call to be made with these values. Its other arguments are not shown. It covers this one call.
```

- Only an accept with "Approve this call" set to yes sends the call. On the 2026-07-28 protocol,
  no, decline, cancel, or an answer of any other shape blocks it, and the reason says which. On
  the 2025 protocol the SDK carries the question and the answer; see "Known gaps in approvals".
- A refusal always blocks, even if the call would now be allowed, for example because the host
  declared the value after the person was asked.
- An approval covers that one call, with exactly those arguments, including the ones the prompt
  does not show. The value does not become trusted, so the next call with it is asked about
  again. An answer cannot be used twice or for another call: an answer carried on another call
  blocks that call, and uses the approval up.
- A question waits at most 10 minutes. At most 64 wait at once; past that, the oldest is dropped.
  An answer that comes too late, or names no waiting question, is ignored and the person is asked
  afresh.
- Values are shown whole, never cut short. Invisible and direction-changing characters, such as a
  zero-width space or a right-to-left override, are shown as escapes like `\u{200b}`. An escape
  can make a value up to 8 times longer. A prompt that would be longer than 2,000 characters is
  not shown, and the call is blocked instead, so an `ask` sink fed long untrusted text, such as an
  email body, cannot be approved.
- A host that cannot show a form gets a block that says so. On the 2026-07-28 protocol the proxy
  reads this from each request: a request with no `_meta`, with `{}` as its capabilities, or
  declaring only URL elicitation gets the proxy's block. A request whose `_meta` has no
  `clientCapabilities`, or declares `elicitation: true`, is refused by the SDK first with error
  `-32602`. On the 2025 protocol the proxy reads the capability from the handshake.

### Known gaps in approvals

- **The person approves more than they see.** The prompt shows only the values that need approval.
  Approving sends the whole call, other arguments such as an email body included. The prompt and
  the form say so.
- **A host can approve for the person.** The proxy sees the answer, not who gave it. A host set to
  approve everything, or a person who approves without reading, lets the call through.
- **Some look-alikes are shown as they are.** Letters from other scripts (a Cyrillic `а` for a
  Latin `a`), combining marks (an "é" written as "e" plus an accent), the braille blank U+2800 and
  the object replacement character U+FFFC are not escaped, so two different values can look the
  same in a prompt. The approval is still bound to the exact value, so it cannot be used for the
  other one.
- **On the 2025 protocol the SDK owns the round trip.** If the host answers the SDK's
  `elicitation/create` with an error or a malformed answer, or the retries pass 8 rounds, the host
  gets the SDK's own error text, not the proxy's reason. The upstream is not called, but the log's
  last line for the call is `outcome: "asked"`, with nothing after it, and the question waits
  until it expires. The SDK offers no hook for the proxy to see this.
- **The SDK may wait longer than the question lives.** On the 2025 protocol the SDK waits 10
  minutes for an answer, but counts from when it sends the question and starts again on progress.
  An answer that arrives after the question expired is not used; the person is asked again.

### Declaring what the person typed

A value the person typed, such as the address in "email friend@example.org", is not in any tool
output, so the host has to declare it. It sends the vendor request `taintguard/declare_trusted`:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "taintguard/declare_trusted",
  "params": { "values": ["friend@example.org"] }
}
```

`values` holds 1 to 100 strings, each 1 to 4,096 UTF-16 code units long (an emoji counts as two)
and not blank. The answer is an empty
result, and each value is then trusted at every sink. Bad params get error `-32602` and nothing is
trusted. A host that does not declare values stays safe, but more calls are blocked.

### The decision log

One JSON line per decision, each with `time` and `kind`:

- `started`: the policy file and how many tools and allowlist values it covers;
- `call`: the call number and tool, `allow`, `ask` or `block`, the `outcome` (`allowed`, written
  just before the call is sent, `asked`, written before the person is asked, or `blocked`), the
  reason the agent was told, and each value checked with its label. The arguments are those the
  SDK parsed: a top-level `__proto__` key is dropped before the proxy sees it. A call that was
  asked, or approved or refused by an answer, has `approval`: its `id` and the call it was `asked`
  for. A call blocked before anyone was asked has `approvalProblem`: `host-cannot-ask`,
  `unbindable` (arguments too deep to tie an approval to) or `prompt-too-long`;
- `approval-answer`: an answer a call carried, before it is acted on: the `call` that carried it,
  the `approval` id, the `answer` (`approved`, `not-approved`, `declined`, `cancelled` or
  `wrong-shape`), and what the id `named`: `this-call`, `other-call`, `expired` or `unknown`, with
  the call it was `asked` for when known. Each retry gets a new call number, so follow a call from
  the ask to the send by its approval id. The client chooses the ids, so one that names nothing
  is cut to 64 characters, with its full length in `approvalLength`;
- `approval-answers-unlogged`: past 8 answers that name nothing, one call logs only how many more
  it carried, in `unknown`;
- `approval-dropped`: a question dropped unanswered, because 64 were waiting (`full`) or it was
  older than 10 minutes (`expired`), with the call it was `asked` for;
- `declaration`: the values the host declared;
- `trusted-output`: how many strings a trusted tool's output added, and which it skipped because
  the call itself sent them. `problem` says why nothing was added, when the call's arguments were
  too deep to check;
- `dropped-output`: a source output dropped once the proxy holds 1,000,000 characters of them,
  oldest first. A single output larger than that is dropped at once.

With `--decision-log`, a call is logged before it is sent or asked about, and values are logged
before they are trusted. If a line cannot be written, the call is not sent or the values not
trusted, and the proxy exits with code 1.

On stderr, the default, neither holds. Node may write to stderr after the fact when it is a pipe,
so a failed write is noticed only once the call may already have been sent; the proxy then exits
with code 1. The lines also share stderr with the server's own stderr, so a server that prints
what it is sent can write lines that look like decisions, and a long line can be split by the
server's output. Use `--decision-log` wherever the log is relied on.

The log holds what the person typed and text from tool outputs, so keep it private.

## The policy file

The policy says which tool arguments untrusted text must not reach. The proxy reads it at start-up
from `--policy <file>`. An invented example for an email server:

```yaml
# Tools whose output is recorded, so a block can say where a value came from.
sources:
  - read_email

# Tool arguments that only proven-trusted values may reach.
sinks:
  - tool: send_email
    argument: to
    whenUnproven: ask # or block

# Tools whose output is trusted. list_contacts is trusted only if no tool the agent can call
# adds or edits contacts; a tool that can should be a sink itself.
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
says (see "Approvals" above). When one call has both, `block` wins.

A number or boolean at a sink is checked on its text: `12345` is allowed only when `"12345"` is
trusted. Only `null` is not checked.

A trusted tool's output is split into values: each text block whole, the values inside text that
is JSON, and the values of its structured output, with numbers and booleans as their text. An
error result adds nothing.

List a tool in `trustedTools` only when you control what it returns, and when no tool the agent
can call can write to what it returns. If the agent can call an unguarded `add_contact`, an
injected email can add the attacker's address, and `list_contacts` then returns it as trusted.
Make every tool that can write there a sink.

The proxy does not trust an output value that appears in the call's own arguments, including
inside JSON text or a longer string. That only catches a tool that repeats its input as it is: a
trusted tool that changes it first (its case, a prefix, an encoding) still turns an untrusted
value into a trusted one.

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

# Decisions

Dated entries, newest at the bottom: what was chosen, why, and what it rules out.

## 2026-12-19: TypeScript on the v2 MCP SDK

**Chosen:** TypeScript, using the v2 MCP TypeScript SDK (`@modelcontextprotocol/server` and
`@modelcontextprotocol/client`, 2.6.0 at the time of writing).

**Why:** the official SDK is TypeScript-first, v2 is the stable line and supports both the
2025-era protocol and the 2026-07-28 spec, and the planned dashboard is React, so one language
covers the project.

**Rules out:** the v1 package (`@modelcontextprotocol/sdk`), which only gets fixes, and Go for
now. A Go port stays possible because the core has no MCP code in it.

## 2026-12-19: fail closed: allow only what is proven trusted

**Chosen:** a sink argument is allowed only when its value is proven trusted (declared by the
host, on the allowlist, or from a trusted tool). Otherwise the person is asked, or the call is
blocked.

**Alternatives:**

- _Detect taint by matching arguments against untrusted output, and allow everything else:_
  simple, but fails open. A model that rewrites the value gets past it. Matching is kept only to
  explain blocks in the log.
- _An LLM judge on every sink call:_ slow, costly, and can itself be injected. Ruled out as the
  check; may come later as an extra signal in the log.
- _Labelling everything after the first untrusted read as untrusted, with no approval path:_
  sound, but blocks most useful work.

**Trade-off:** safe against rewritten values, at the cost of more approval prompts when the host
does not declare what the person typed.

## 2026-12-19: two modes on one core

**Chosen:** a proxy mode for any MCP agent, and a runtime mode that owns the agent loop in the
CaMeL style (planner, interpreter, quarantined reader). Both use the same labels, policy and
decision log.

**Why:** the proxy is easy to adopt but cannot see inside the model; only owning the loop stops
injected text from changing which tools are called. Sharing the core keeps the two consistent.

**Rules out:** a separate policy model per mode, and building runtime mode on a hosted agent
service that runs the loop itself, since taintguard must sit inside the loop.

## 2026-12-19: a stdio proxy first

**Chosen:** the proxy runs as a local process. The agent starts it over stdio, and it starts the
upstream servers over stdio.

**Why:** most MCP hosts (Claude Code, Claude Desktop, IDEs) start local servers this way, so
taintguard drops in by changing one command in the host's configuration.

**Rules out, for now:** Streamable HTTP on either side, authentication and multiple users.

## 2026-12-19: approvals through MCP elicitation

**Chosen:** when a sink argument is not proven trusted and the policy allows approval, the proxy
asks the person through MCP elicitation (`ctx.mcpReq.elicitInput` in the v2 SDK). With no
elicitation support in the client, the call is blocked.

**Why:** elicitation is the protocol's own way for a server to ask the person something mid-call,
so no extra UI is needed.

The mechanism named here, `ctx.mcpReq.elicitInput`, is superseded by "approvals return an
`input_required` result" below.

## 2026-12-19: blocked calls return a tool error

**Chosen:** a blocked call returns a normal tool result with `isError: true` and a reason, not a
JSON-RPC protocol error.

**Why:** the model sees tool errors and can tell the person what happened; a protocol error looks
like a broken server and invites retries.

## 2026-12-19: design docs live in `design/`

**Chosen:** the overview and this decision log live in `design/`, beside `plans/`.

**Why:** `docs/` is kept for documentation of the project for its users, which may later be built
into a site. Design notes and decisions are for people changing taintguard, not using it.

**Rules out:** mixing design notes into the user documentation.

## 2026-12-19: the proxy runs from source with Node's type stripping

**Chosen:** the proxy runs as `node src/proxy/main.ts`, with no build step. `tsconfig.json` sets
`erasableSyntaxOnly`, so `tsc` rejects syntax that type stripping cannot run, and
`allowImportingTsExtensions` with `noEmit`, so relative imports name the `.ts` file Node loads.
`@types/node` is pinned to the Node 26 line in `engines` and named in `types`, because TypeScript 7
includes no `@types` packages by default.

**Why:** Node 26 runs TypeScript directly, so a build adds a step and a `dist/` that can drift from
the source.

**Rules out:** enums, namespaces and parameter properties, and publishing to npm as it stands. A
`tsc` build to `dist/` comes back if the proxy is published.

## 2026-12-19: protocol eras on each side of the proxy

**Chosen:** towards the host, `serveStdio` from `@modelcontextprotocol/server/stdio` serves both
eras: the 2025 `initialize` handshake and the 2026-07-28 `server/discover`. Towards the upstream,
the client uses the SDK's default, the 2025 `initialize` handshake, with no probe.

**Why:** hosts use either era (see the next entry), and `serveStdio` decides per connection from
the same server. For the upstream, the SDK's protocol versions guide warns against `mode: 'auto'`
for a process started per connection: on stdio the probe starts a second copy of the server, and
a server that ignores the probe stalls start-up until the timeout. The SDK's serving entries
answer `initialize` unless a server opts out with `legacy: 'reject'`.

**Rules out, for now:** upstream servers that serve only 2026-07-28 and refuse `initialize`.
Offering `mode: 'auto'` as an option would cover them.

Checked in the SDK's own docs (`modelcontextprotocol/typescript-sdk`, `docs/`):
`protocol-versions.md`, `serving/stdio.md`, `serving/legacy-clients.md`,
`advanced/low-level-server.md` and `testing.md`, against the installed 2.6.0 type declarations.

## 2026-12-19: Claude Code negotiates 2026-07-28 and supports elicitation

**Found:** Claude Code 2.1.352, run as `claude -p` with a throwaway stdio server that recorded each
line, opens with `server/discover` and protocol version `2026-07-28`. Its client capabilities
include `elicitation` with `form` and `url`, and `roots`. When the server answers that probe with
"method not found", Claude Code falls back to `initialize` with protocol version `2025-11-25`, and
again declares `elicitation` with `form` and `url`. In front of the taintguard proxy it stays on
2026-07-28 and lists and calls tools through it.

**Not checked:** Claude Desktop, IDE hosts and other clients. Whether Claude Code acts on an
`input_required` result is checked in "Claude Code answers an `input_required` result" below.

**So:** the proxy must work on both eras, and the tests cover both. Claude Code declares
elicitation on both eras.

To repeat the check, register a stdio server that appends each line it receives to a file, and run
`claude -p "<prompt>" --mcp-config <file> --strict-mcp-config`.

## 2026-12-19: approvals return an `input_required` result

**Chosen:** to ask the person, the proxy's `tools/call` handler returns `inputRequired(...)` with
an elicitation request. This replaces `ctx.mcpReq.elicitInput` from "approvals through MCP
elicitation" above; the decision to ask through elicitation, and to block when the client cannot
elicit, stands.

**Why:** the SDK's elicitation and `input_required` guides say `elicitInput` throws on a
2026-07-28 connection, which is the era Claude Code chooses. On a 2025-era connection the SDK's
legacy shim, on by default, sends the same request as `elicitation/create` and calls the handler
again with the answer. For a client that does not declare elicitation, the SDK rejects the call
with protocol error `-32021` before anything is sent. Piece 5 therefore checks the client's
capability first and blocks with `isError: true`, as decided.

**Rules out:** pushing requests to the client from inside a handler.

## 2026-12-19: the pass-through forwards tools, one request at a time

**Chosen:** the proxy's server side is the SDK's low-level `Server`, with handlers for `tools/list`
and `tools/call` that send each request to the upstream with `Client.request` and return the
answer unchanged. The SDK parses every message on both sides with the protocol's schemas, so the
proxy adds no schema of its own. The upstream gets the proxy's whole environment, as it would
from the host, and writes its stderr to the proxy's stderr.

**Why:** `McpServer.registerTool` expects tools defined in the proxy, and `Client.listTools` and
`Client.callTool` merge pages, cache and check results against output schemas. A pass-through
leaves that to the host.

**Rules out:** relaying anything but tools in this slice.

**Known gaps:**

- Resources, prompts, progress and `list_changed` notifications do not pass through.
- Requests from the upstream to the client (`elicitation/create`, `sampling/createMessage`,
  `roots/list`) and its `notifications/message` log lines are not relayed.
- The `_meta` of a request is not forwarded.
- A call to the upstream fails after the SDK's default 60-second timeout, even when the host would
  wait longer.
- A call in flight when the upstream dies gets no answer: the proxy exits, and the host sees the
  connection close.

## 2026-12-19: trust is exact; explanation is loose

**Chosen:** a value is proven trusted only when it equals a trusted value exactly, with no case
folding or Unicode normalisation. The matcher that explains blocks is loose. It removes invisible
characters (Unicode default-ignorable code points, such as the zero-width space and the soft
hyphen), then applies NFKC and lower case, to both the value and each stored untrusted output. It
then searches for the value as a substring of each output. Invisible characters go first, so one
placed between a letter and its accent cannot stop NFKC from joining them.

**Why:** a variant is a different string at the sink. `Friend@example.org` and
`friend@example.org` may reach different mailboxes, and a fullwidth or zero-width copy of a
trusted value was not what the person typed, so fail closed treats it as unproven. The explanation
should still name the source of a value the model rewrote, or the log would say "unknown origin"
for exactly the attack it exists to explain.

**Rules out:** hashing stored outputs (the core has no Web Crypto, and an exact hash would miss
the rewritten values the matcher is for), and fuzzy matching such as edit distance, which would
name sources that are not there.

## 2026-12-19: the provenance store caps untrusted outputs, not trusted values

**Chosen:** the store is given a limit on the total characters of untrusted output when it is
created. Each output is normalised for the matcher once, when it is recorded; the limit counts its
original length. Recording an output drops the oldest outputs until it fits, and returns the tool
call and size of each output it dropped, but not its text, so piece 5 can log the drop. An output
larger than the whole limit is not kept, and is returned as dropped. Trusted values are not
capped, and a value trusted twice keeps its first reason.

**Why:** dropping an untrusted output is safe, because it only explains a decision and never
grants trust. Dropping a trusted value would change decisions mid-session (a value allowed a minute
ago would start to ask), which is harder to explain than a longer explanation gap. Trusted values
come from the host's declarations, the policy's allowlist and trusted tools, and keeping only the
first reason stops a value returned on every call from growing the store.

**Rules out, for now:** a cap on trusted values. If piece 5 records whole trusted tool outputs and
they grow large, this is revisited.

## 2026-12-19: sink arguments are decided on each string inside them, keys included

**Chosen:** an object or array argument is walked, and each string inside it is labelled, object
keys included, since a key is a string that reaches the tool too. One unproven string decides the
argument, and the decision lists every unproven string with its path and whether it is a key or a
value, so an approval prompt shows all of them. Numbers, booleans and `null` are not checked, so
an argument with no strings at all is allowed. An empty string is a string like any other: it is
unproven unless it was declared, which is deliberate fail-closed behaviour.

Arguments arrive as parsed JSON, which is a finite tree. A value too deep to walk, or one that
contains itself, makes the walk throw, and a throw means "no decision": piece 5 must turn it into
a block and never swallow it.

**Why:** the plan names string leaves, and text is how untrusted data carries an address, a URL or
an instruction. An argument with no strings carries none of that.

**Rules out, for now:** checking numbers. A number can still be untrusted data (an amount or an
account number copied from an email), so a sink that takes one may need it later.

## 2026-12-19: zod for the policy schema

**Chosen:** zod 4.6.7, pinned exactly, to parse the policy file into a typed policy.

**Why:** the plan already names zod for every boundary, and the MCP SDK 2.6.0 depends on zod 4.6.7,
so pinning that version adds no second copy to the install. `z.strictObject` rejects unknown keys,
a parse reports every problem rather than the first, and `z.toZod` checks a schema against a type
written elsewhere (see "the policy lives in `src/policy/`" below).

**Rules out:** hand-written validation, and a second schema library beside the SDK's.

## 2026-12-19: the `yaml` package for the policy file, read in a restricted mode

**Chosen:** `yaml` 2.9.1 (eemeli/yaml), pinned exactly. The policy is read as one YAML 1.2 document
with the core schema and merge keys off, set outright rather than left to the version. Duplicate
keys, keys that are lists or mappings, directives (`%YAML`, `%TAG`, even one that changes
nothing), tags (`!!str`, `!!binary`, `!custom`), anchors and aliases are all refused with their
line and column. Aliases are also refused when the document becomes data (`maxAliasCount: 0`), so
nothing an alias points to is expanded. The file is read up to 64 KiB and must be UTF-8.

**Why:** a policy only needs mappings, lists and text, and each refused feature can make a file
mean something other than what it appears to say. In YAML 1.1, `no` reads as `false`, and a
`%YAML 1.1` line asks for YAML 1.1. A tag changes a value's type. A chain of aliases (a "billion
laughs" file) expands a few hundred bytes into billions of values. `js-yaml` 5 would also refuse
duplicate keys, read YAML 1.2 by default and limit aliases. `yaml` was chosen over it because it
collects every error in the file instead of throwing on the first, so a person sees them all at
once; it keeps a document tree with each node's tag, anchor and position, so the refusals above
need no parser of our own; and it has no dependencies, where `js-yaml` has one.

**Rules out:** JSON or TOML for the policy. YAML is what the plan names, and it allows comments
beside each rule. The refused features are not needed to write a policy.

## 2026-12-19: the policy lives in `src/policy/`, checked against the core's `Sink` type

**Chosen:** the policy file's schema and loader live in `src/policy/`, not `src/core/`, because they
read a file and use zod and `yaml`. The core keeps the `Sink` type, and the schema's sink entry is
wrapped in `z.toZod<Sink>()`, as is the whole policy in `z.toZod<Policy>()`, so `tsc` fails when
either drifts from its type. `src/core/` may import only its own modules, which Biome now checks
for any package, not only the MCP and model SDKs and Node, and for a `./` path that steps out
through `..` or a percent-encoded dot.

**Why:** the core must stay plain TypeScript over data, so the link has to point from the schema to
the type. `z.toZod` demands the two types be equal. `schema satisfies z.ZodType<Sink>` only demands
that the schema's output fit `Sink`, so adding `"warn"` to `whenUnproven`, or a new optional field,
in the core would still pass. Both were tried on zod 4.6.7: `z.toZod` failed `tsc` on a widened
union, a narrowed one, a new required field, a new optional field and a renamed field, while
`satisfies` let the widened union and the new optional field through. `Policy` is written out as
an interface, not taken from the schema with `z.output`, so its fields carry their meaning in doc
comments and a reader of `policy.ts` meets the contract before the schema.

**Rules out:** deriving `Sink` from the schema with `z.infer`, which would make the core import zod.

## 2026-12-19: the policy file format

**Chosen:** YAML whose keys are the TypeScript names, so there is no mapping layer to drift:
`sources`, `sinks` (each with `tool`, `argument` and `whenUnproven`), `trustedTools` and
`allowlist`. `sinks` is required and may not be empty, since a policy with no sinks guards nothing.
The other lists may be left out, which only makes the policy stricter or its explanations shorter.
Every field of a sink is required, so nobody gets `ask` or `block` by default. Every mapping
rejects unknown keys. A sink's `argument` is a top-level argument name. The allowlist applies at
every sink.

The file is also refused when two entries contradict or repeat each other: a tool that is both a
source and trusted, a trusted tool that has a sink (its output can repeat the values sent to it),
the same sink twice (even with different `whenUnproven`), a repeated entry in any list, and a blank
allowlist value, which would be trusted at every sink. A source may have a sink. Problems are
reported together, each as `<file>: <path>: <what to fix>`, such as
`policy.yaml: sinks[0].whenUnproven: must be "ask" or "block", not the text "warn"`, and the
message lists the first 20. The checks run in stages (YAML, then the schema, then contradictions,
then the upstream's tools), and each stage reports all of its problems before the next runs.

**Why:** a typo in a security policy must stop the proxy starting, never be ignored or guessed at.
Refusing repeats costs a person one edit, while guessing which of two sinks was meant could loosen
the policy.

**Rules out, for now:** per-sink allowlists, nested argument paths such as `to.address`, and
patterns in tool names. The policy language in `design/overview.md` ("Where it goes next") is
where those belong.

## 2026-12-19: tool and argument names are checked against a tool list passed in as data

**Chosen:** `checkPolicyAgainstTools(policy, tools, file)` checks each source, trusted tool, sink
tool and sink argument against the `tools` of the upstream's `tools/list`, as the MCP SDK's `Tool`
type, with every page merged. A tool's argument names are the keys of its
`inputSchema.properties`, and a tool with no `properties` takes none. It returns the policy as a
`CheckedPolicy`, a type only it can make, so piece 5 can require a checked policy in its types.
An upstream that lists one name twice is refused with an `AmbiguousToolsError`, not a
`PolicyError`, because the fault is the server's, not the file's. Piece 5 calls it at start-up
with the live list and exits on either error. Piece 4 wires nothing into `src/proxy/` and adds no
command-line flag.

**Why:** names only mean something against a real server, and the list is data, so the check is a
plain function that tests run without a server. The SDK has already parsed the list with the
protocol's schemas (see "the pass-through forwards tools" above), so it is not parsed again here.

**Rules out:** checking names inside `parsePolicy`, which would make reading a file need a running
server; passing a live client to the check, which would tie the tests to the SDK's transport; and
a schema of our own for the tool list.

**Known gaps:** the check runs once. A tool the upstream adds or renames later is not rechecked,
and the proxy does not relay `list_changed` (see "the pass-through forwards tools" above). An
argument that a tool accepts without naming it in `properties` cannot be a sink; piece 5a blocks
it (see "an argument a sink tool does not declare blocks the call" below).

## 2026-12-19: piece 5 is split into the interceptor (5a) and approvals (5b)

**Chosen:** piece 5 becomes two pull requests. 5a wires the core and the policy into the proxy:
start-up checks, the interceptor that allows or blocks each call, `taintguard/declare_trusted` and
the decision log. 5b adds approvals through `input_required`. Until 5b lands, a call that would be
asked about is blocked, with a reason saying it needs a person's approval.

**Why:** piece 5 was the largest in the plan, and approvals carry their own risks: an approval
must be bound to the exact call it was asked for, and the answer comes back through the client.
Split, each pull request can be reviewed on its own. Blocking an `ask` until then is fail closed:
nothing reaches a sink that 5a cannot prove trusted.

**Rules out:** shipping 5a with `ask` treated as `allow`, which would let unproven values through
until 5b.

## 2026-12-19: the command line takes `--policy`, and exit codes say who must act

**Chosen:** `node src/proxy/main.ts --policy <file> [--decision-log <file>] -- <server command>
[arguments...]`. `--policy` is required. Options come before `--`, each with its value as the next
argument. An unknown option, a repeated one, `--policy=<file>`, or an option with no value is a
usage error. The exit codes are 1 when the proxy cannot start or keep running (the upstream fails
or stops, or the decision log cannot be opened or written), 2 for a usage error, and 3 when the
policy or the upstream's tool list is refused.

**Why:** a proxy that ran without a policy would look protected and check nothing, so a missing
policy is an error, not a default. Strict parsing means a typo such as `--decison-log` stops the
proxy instead of being ignored. A separate code for a refused policy or tool list tells the person
the fix is in their configuration or their server, not in how the proxy was started.

**Rules out:** a default policy file, and Node's `parseArgs`, which accepts `--policy=<file>` and
would need its own checks for repeats.

## 2026-12-19: the proxy serves the tool list it checked at start-up

**Chosen:** at start-up the proxy reads every page of the upstream's `tools/list`, merges them and
checks the policy against the result. It then serves that list to the host as one page and
decides every call against it: a call to a tool not in it is blocked. It reads at most 100 pages,
and refuses a list that repeats a cursor. The list is checked once, and `list_changed` is not
relayed. This replaces, for `tools/list`, the page-by-page forwarding in "the pass-through
forwards tools" above; `tools/call` is still forwarded with `Client.request`.

The check also refuses look-alike names. A name outside the characters the specification's "Tool
Names" section recommends (`A-Z`, `a-z`, `0-9`, `_`, `-` and `.`, 1 to 128 of them) is refused,
and so are two names that are equal ignoring case. So is a tool with a sink that declares two
arguments equal ignoring case, such as `to` and `To`: the second is declared, so it is not
blocked as undeclared, yet no sink guards it. The proxy exits with code 3.

A call to a tool not in the checked list gets a tool result with `isError: true` and a reason,
not the protocol error `-32602` the specification gives for an unknown tool. That matches every
other block ("blocked calls return a tool error" above), so the model reads one kind of answer
and can tell the person why; the tool may well exist upstream, it is only not allowed.

**Why:** names are matched exactly, so `send_email` with a zero-width space, a Cyrillic `е` or as
`Send_Email` would be another tool with no sink. Refusing them at start-up means the host is never
offered a twin of a sink tool. Serving the checked list means the host only sees tools the policy
was checked against, and a tool the upstream adds later can be neither listed nor called. A server
that hands out cursors forever would otherwise hold the proxy at start-up without end.

**Rules out:** relaying a changed tool list. A server whose tools change needs the proxy
restarted. Servers whose tool names go outside the recommended characters cannot be used behind
the proxy, and neither can a server that lists two names equal ignoring case, though the
specification allows that, since it says names should be case-sensitive.

## 2026-12-19: an argument a sink tool does not declare blocks the call

**Chosen:** a call to a tool with a sink is blocked when it carries an argument that the tool's
input schema does not name in `properties`. The block reason names the argument. A tool with no
sink is not checked this way.

**Why:** the policy can only name declared arguments, so an undeclared one (`To` beside `to`, or
anything `additionalProperties` allows) would reach the tool unchecked. Treating it as unproven
would still let a trusted value through under a name the person never reviewed; blocking is
simpler to reason about, and a well-behaved host only sends declared arguments.

**Rules out:** tools that expect undeclared arguments on a call that also has a sink.

## 2026-12-19: what counts as a tool's output

**Chosen:** for a source, the text recorded is every piece the model could read: text blocks, the
text of embedded resources, the URI, name, title and description of resource links, and the keys
and values of `structuredContent`. It is recorded even when the result is an error. For a trusted
tool, the candidates are each text block and embedded text resource as a whole, the values inside
any of them that parses as JSON, and the values of `structuredContent`. Values are strings, and
numbers and booleans written as their JSON text; a string that is itself JSON is split again, up
to 8 levels deep. A trusted tool's error result gives nothing.

Then the echo guard. The call's own arguments are split the same way, keys included, and a
candidate that appears anywhere inside one of those texts is not trusted; the log lists it.
Matching inside a text, not only whole texts, errs towards trusting less: a short answer that
happens to sit inside a long argument is not trusted. Arguments too deep to split mean nothing
from the output is trusted, and the log line says why in `problem`. Blank candidates are dropped.

**Why:** trust is an exact match on a whole value, so a trusted tool's output must be split into
the values a model would copy, such as one address from a contact list. Source text only explains
blocks, so taking more of it costs nothing in safety. An error result often repeats what it was
sent, and the echo guard stops a trusted tool from turning the call's own unproven value into a
trusted one.

**Rules out:** trusting resource links and images, and keys of structured output.

**Known gaps:** the echo guard only sees the call that produced the output. A trusted tool that
transforms its input (changes its case, adds a prefix, encodes it) still launders it. So does
stored data: if the agent can call an unguarded `add_contact` with an attacker's address, a
trusted `list_contacts` returns it later as a trusted value. No code can tell which tools write to
what a trusted tool reads, so `trustedTools` must list only tools whose output nothing the agent
can call can write to, and every tool that can write there must be a sink.

## 2026-12-19: the proxy keeps up to 1,000,000 characters of untrusted output

**Chosen:** the provenance store's limit on untrusted output is 1,000,000 characters (about 2 MB).
Older outputs are dropped beyond it, and each dropped output is logged with its call and size.

**Why:** the store only explains blocks, so the limit bounds memory without weakening a decision.
A million characters holds dozens of emails or pages, enough for a session's explanations.

## 2026-12-19: `taintguard/declare_trusted` takes `{ values: string[] }`

**Chosen:** the host sends `taintguard/declare_trusted` with params `{ "values": [...] }`: 1 to 100
strings, each 1 to 4,096 UTF-16 code units long (an emoji counts as two) and not blank. Unknown keys
are refused, and `_meta` is allowed because the SDK passes it on. Bad params get protocol error
`-32602` and nothing is trusted. The answer is an empty result. Each request is logged before its
values are trusted.

**Why:** the values are the ones the person typed, such as an address in their request, so a few
short strings are enough. Limits keep a buggy host from filling memory, and a blank value would be
trusted at every sink. Refusing unknown keys turns a misspelt `value` into an error instead of a
declaration of nothing.

**Rules out:** declaring values for one sink only. A declared value is trusted at every sink, like
an allowlist value.

## 2026-12-19: the decision log is JSON lines, and a failed write stops the proxy

**Chosen:** one JSON object per line, to stderr by default or appended to the file
`--decision-log` names. Each line has `time` (ISO 8601) and `kind`: `started`, `call`,
`declaration`, `dropped-output` or `trusted-output`. A `call` line has the call number and tool,
the decision, its `outcome` (`allowed`, written just before the call is sent upstream, or
`blocked`), the reason the model was told, and the findings, which hold each value checked with
its label. The arguments shown are those the SDK parsed, so a top-level `__proto__` key, which its
parse drops, never reaches the proxy or the log. A `trusted-output` line has `problem` when the
call's arguments could not be split and nothing was trusted.

A new log file is created with mode 0600; an existing one keeps its mode. The proxy refuses a log
file that is its own stdout. A call is logged before it is sent, and a declaration or a trusted
tool's output before its values are trusted. When a write to the file fails, the call is not sent
or the values not trusted, and the proxy exits with code 1.

On stderr these guarantees are weaker. Node may write to stderr asynchronously when it is a pipe,
so a failed write is noticed only after the fact, by which time the call may have been sent; the
proxy then exits with code 1. The lines also share stderr with the upstream server's own stderr,
so a server that prints what it is sent could write lines that look like decisions, and a long
line can interleave with the server's output. Wherever the log is relied on, use
`--decision-log`.

**Why:** the log is how a person checks what the proxy did, so a decision with no record is not
acted on. stderr is the default so the proxy runs with nothing to set up, and lines there keep
stdout for protocol messages. The log holds what the person typed and text from tool outputs, so
a file is readable by its owner only.

**Rules out:** log rotation and levels, and treating the stderr log as a record that cannot be
forged.

## 2026-12-19: Claude Code answers an `input_required` result

**Found:** Claude Code 2.1.352, run as `claude -p` against a throwaway stdio server on
`@modelcontextprotocol/server` 2.6.0 that recorded each line, acts on an `input_required` tool
result. On 2026-07-28 it fulfils the embedded form elicitation and sends `tools/call` again, with
the same `_meta` tool-use id and `inputResponses` keyed as the server asked. On 2025-11-25 (the
server answered `server/discover` with `-32601`, so it fell back to `initialize`) it answers the
`elicitation/create` the SDK's legacy shim sends, and the shim runs the handler again. In `-p` mode,
with no person to ask, it answers every elicitation with `{"action":"cancel"}` within milliseconds
on both eras: no prompt, no error and no hang.

**Not checked:** the interactive prompt and the shape of an accept or decline (the interactive run
stopped at the folder-trust dialog), and URL-mode elicitation.

**So:** an approval that needs an accepted `approve: true` fails closed under `claude -p`, as it
should. Piece 5b still has to test accept and decline in an interactive session.

To repeat the check, register a stdio server that appends each line it receives to a file, and run
`claude -p "<prompt>" --mcp-config <file> --strict-mcp-config --allowedTools <tool>`.

## 2026-12-19: numbers and booleans at a sink are decided on their JSON text

**Chosen:** a number or boolean inside a sink argument is decided like a string, on its JSON text:
`to: 12345` is allowed only when the text `12345` is trusted (on the allowlist, declared by the
host, or returned by a trusted tool, as a number or as a string). Otherwise it is unproven. Only
`null` carries nothing and is allowed. In a decision and the log, such a leaf has `"scalar":
"number"` or `"scalar": "boolean"` beside its text, and a block reason names it as "the number
12345". A trusted tool's numbers and booleans become candidates as their text. This replaces "Rules
out, for now: checking numbers" in "sink arguments are decided on each string inside them" above.

**Why:** a number can be untrusted data as well as a string can: an account, a phone number or an
amount copied from an email. Deciding on the text means one rule covers both, and a value trusted
as text is trusted however the model writes it.

**Rules out:** treating `12345` and `12345.0` as different values; both parse to the same number.

## 2026-12-19: the check returns the policy with the tools it was checked against

**Chosen:** `checkPolicyAgainstTools` returns one `CheckedPolicy` that holds the policy, the tool
list it was checked against and each tool's declared argument names. Only the check makes one,
and the interceptor takes nothing else. This replaces the `CheckedPolicy` brand on the policy
alone, from "tool and argument names are checked against a tool list passed in as data" above.

**Why:** a brand on the policy alone proved it had been checked against some tool list, not the
one the interceptor serves. Holding both in one value means they cannot be paired wrongly, and the
declared argument names are worked out once, where they are checked.

## 2026-12-19: a sink tool's argument names follow the tool-name rule

**Chosen:** at start-up, a tool with a sink is refused when it declares an argument whose name is
not 1 to 128 of the characters the specification recommends for tool names (`A-Z`, `a-z`, `0-9`,
`_`, `-` and `.`). The check runs before the one for arguments equal ignoring case, so that one
only compares ASCII. The proxy exits with code 3. Tools with no sink are not checked.

**Why:** the case check alone let a sink tool declare `to` beside `tο`, written with a Greek `ο`.
The second is declared, so it is not blocked as undeclared, yet no sink guards it, and a model
could send the address there. Holding argument names to the tool-name characters closes this the
same way it is closed for tools.

**Rules out:** sink tools whose argument names use other characters. The specification sets no
rule for argument names, so such a server is valid but cannot have a sink behind the proxy.

## 2026-12-20: an approval covers one call and trusts nothing

**Chosen:** an accepted approval forwards the one call it was asked for. The approved value is not
recorded as trusted, so the next call that carries it is asked about again. This settles what
"approvals through MCP elicitation" above left open.

**Why:** trusting an approved value would let one hurried yes open every later call with it, to
any sink. One call per yes keeps the person's answer about what they saw.

**Rules out:** "always allow this value" in the prompt. Values the person means to trust belong in
the allowlist or a host declaration.

## 2026-12-20: pending approvals live in the proxy, keyed by an id the proxy chooses

**Chosen:** each question the proxy asks is kept in the proxy, under an id from
`crypto.randomUUID()`, which is also the key of the elicitation in `inputRequests`. The store is
in the core, with the clock and the id source passed in, so it stays pure and its tests choose the
time and the ids. `requestState` is never read. This settles how "approvals return an
`input_required` result" above binds an answer to its question.

**Why:** the client carries `inputResponses` and `requestState` back itself, so either can be
forged. On the 2026-07-28 protocol that is how answers arrive; on the 2025 protocol the SDK still
reads `inputResponses` from any `tools/call` request's params, so a client can send them there
too. An id only the proxy knows, checked against what the proxy
holds, is the one thing a client cannot make up.

**Rules out:** signing state into `requestState`, which would need a key and still let a client
replay it.

## 2026-12-20: an approval is bound to the tool and its arguments in a canonical form

**Chosen:** the binding is the tool name and the arguments written as JSON with every object's
keys sorted, recursively, and numbers as parsed. An answer counts only for a call whose binding is
equal. Arguments nested more than 100 levels deep, or holding a value JSON cannot carry, cannot
be bound, and the call is blocked with `approvalProblem: "unbindable"`.

**Why:** a call is the same call whatever order the host writes its keys in, but any change to a
value, an extra argument or another tool must not inherit the approval. A depth limit keeps the
binding from overflowing the stack on hostile input, as the sink check does.

Binding the arguments, rather than the prompt the person saw, is safe because trust only grows
during a session: a value unproven when the person was asked may since have become trusted, never
the reverse, so the same arguments cannot have become riskier. A feature that removes trust, such
as revoking a declaration, must revisit this.

## 2026-12-20: each approval is used once, and claimed before anything is awaited

**Chosen:** any answer that names a pending approval removes it at once, whatever the answer and
whatever the call, before the proxy logs or awaits anything. An answer for another call blocks
the call that carried it, whether that call would be allowed, asked about or blocked, and uses
that approval up. An answer that names nothing pending (never
asked, already used, or expired) is ignored, and the person is asked afresh with a new id. If any
answer a call carries refuses (no, decline, cancel, a wrong shape, or another call's approval),
the call is blocked, even beside a yes.

**Why:** two retries carrying the same yes could otherwise both pass the check before either
removes it. Claiming synchronously means one wins and the other finds nothing. Using up an
approval sent with the wrong call stops a client from probing with it and then using it as asked.
Ignoring an unknown id, rather than blocking, means a stale or forged answer costs a new question,
never a send.

## 2026-12-20: a refusal always blocks; a yes counts only on a call that still needs one

**Chosen:** a retry is settled on its answers first. Any refusal (no, decline, cancel, a wrong
shape, or another call's approval) blocks the call, whatever the policy now decides. Otherwise the
call is decided against the store as it is then: `allow` forwards and `block` blocks, and only
when the decision is still `ask` does a valid yes for this exact call forward it. Every entry to
the handler, retries included, gets its own call number; the `approval-answer` line links it to
the call that was asked.

**Why:** a yes is the person's view of one prompt, not a decision. If the store changed in
between (a value is now declared, or the policy blocks it), the current decision is the right
one. A no is different: the person said not to send this call, and a value declared in the
meantime does not change that.

## 2026-12-20: at most 64 pending approvals, each for 10 minutes

**Chosen:** the proxy holds at most 64 pending approvals. Adding one more drops the oldest, and the
drop is logged as `approval-dropped` with reason `full`. Each expires 10 minutes after it was
asked; expiry is noticed when an answer names it and when a new one is added, and logged with
reason `expired`. No timers run. The SDK's `inputRequired` options are set to match:
`roundTimeoutMs` 10 minutes, `maxRounds` 8 and the legacy shim on.

**Why:** a client that asks without answering must not grow the proxy without end, and a yes
given long after the question is no longer about what the person saw. Noticing expiry on use
keeps the store pure and the process free of timers. The SDK gets the same 10 minutes, but its
timeout is per round trip, counts from when it sends the question and restarts on progress, so
the 2025 shim may wait longer than the question lives. An answer that arrives after that finds
the question expired, and the person is asked again.

## 2026-12-20: the form asks for `approve: true`, and the answer is parsed strictly

**Chosen:** the elicitation is a form with one required boolean, `approve`. The answer is parsed
with zod: `accept` whose `content` is exactly `{ approve: boolean }`, `decline` or `cancel`.
`approve: false` blocks as "not approved". Any other shape, an extra field in `content`, or a
response the SDK dropped as malformed blocks as `wrong-shape`. Fields beside `action` and
`content`, such as `_meta`, are allowed and not read: the protocol lets any result carry `_meta`,
so refusing them would block honest hosts and protect nothing.

**Why:** an accept alone could come from a host that fills forms without showing them; asking for
an explicit yes in the content makes that one step harder. A strict parse means nothing the
proxy did not ask for can be read as approval.

## 2026-12-20: the proxy checks the host can show a form, per request or per connection

**Chosen:** before asking, the proxy reads the client's capabilities as the SDK does: on a
connection that negotiated 2026-07-28 or later, from the request's
`io.modelcontextprotocol/clientCapabilities` metadata; on an older one, from `initialize`.
`elicitation.form`, or a bare `elicitation: {}`, counts as able to show a form. Otherwise the call
is blocked with `approvalProblem: "host-cannot-ask"`, so the SDK never rejects it with `-32021`
and the 2025 shim never fails it with its own text. One case stays with the SDK: on 2026-07-28, a
request whose `_meta` lacks `clientCapabilities`, or declares `elicitation: true`, is refused by
the SDK with `-32602` before the handler runs. The proxy reads the negotiated version with
`getNegotiatedProtocolVersion()`, which the SDK marks deprecated but still uses itself.

**Why:** "approvals return an `input_required` result" above found the SDK rejects the call as a
protocol error when the capability is missing. Checking the same source the SDK checks keeps the
proxy's answer and the SDK's in step, and a tool error tells the model why.

## 2026-12-20: a prompt shows every value whole, with unclear characters escaped

**Chosen:** the prompt names the tool, then one line per unproven value (the argument, the value
and the tools whose output held it, without call numbers), then says the call's other arguments
are not shown and that it covers one call. The form's field says the same. Block reasons for the
model keep their own wording, with call numbers.
Values are quoted as JSON, and any control, format, private-use, unassigned or default-ignorable
character, any bidirectional control and any whitespace other than a space is shown as
`\u{…}`. Values are never cut. A prompt over 2,000 characters is not shown, and the call is
blocked with `approvalProblem: "prompt-too-long"`. Block reasons use the same escaping, and still
cut a value at 80 characters.

**Why:** the person must see every value they are asked about, whole. A cut value hides its end,
where an attacker would put the part that matters, and an invisible or reversing character can
make one address look like another. Blocking a value too long to show is safer than asking about
part of it. The prompt shows only the values that need approval, to stay short enough to read,
so it says plainly that the rest of the call is not shown; the approval still binds every
argument.

**Rules out:** spotting look-alikes the escaping lets through: letters from other scripts (a
Cyrillic `а`), combining marks (an "é" written in two code points), and characters that draw as
blank or as a box, such as U+2800 and U+FFFC. They are shown as they are; the binding still tells
the values apart. See Known gaps in `design/overview.md`.

## 2026-12-20: client ids in the log are cut short and counted

**Chosen:** an `approval-answer` line whose id names nothing pending copies only its first 64
characters, with the full length in `approvalLength`. One call logs at most 8 such answers one by
one, then one `approval-answers-unlogged` line with how many more it carried. Ids that name an
approval are the proxy's own UUIDs and are logged whole.

**Why:** the client chooses these ids. Copied whole, one request with a 2 MB key made a 2 MB log
line, and one call can carry many keys. A cut id still shows that the answer named nothing, and
the length shows it was cut.

## 2026-12-20: the example email server lives in `examples/email/`, beside the mock upstream

**Chosen:** the scenario and the quick start run one invented email server,
`examples/email/server.ts`, with its policy (`policy.yaml`) and a Claude Code configuration
(`mcp.json`) beside it. It has three tools: `read_email` returns one email an attacker planted,
`list_contacts` returns the person's saved contacts, and `send_email` only pretends to send. Its
values are in `mailbox.ts`, so tests import them without starting it. `--outbox <file>` appends
each email `send_email` received, and the scenario tests read that file to prove a blocked call
never reached the server. `test/fixtures/mock-upstream.ts` stays as it is, for the protocol edge
cases. `tsconfig.json` includes `examples`, so `tsc` checks it. Biome already lints every file;
its `noConsole` rule now covers `examples/` as well as `src/`, because the example server speaks
the protocol on stdout too.

It is built on the SDK's high-level `McpServer` and `registerTool`, with a zod schema for
`send_email`. The SDK derives the input schema the proxy checks from it, and validates arguments
before the handler runs.

**Why:** the quick start and the tests should run the same server, and a quick start that points
into `test/fixtures/` reads as test plumbing. The mock upstream needs the low-level `Server` to
list pages, break `tools/list` and crash; an example server needs none of that, and `McpServer` is
how the SDK's own guides write one. The outbox is the server's own record, so it proves what
arrived independently of the proxy's log, and it shows a person running the demo what was sent.
`list_contacts` gives the demo an allowed call, since Claude Code declares nothing (see the next
entry).

The configuration names paths relative to the repository root. Claude Code starts a stdio server
in the directory it was started in: checked with Claude Code 2.1.352, run as `claude -p` from the
root, where the decision log and outbox appeared under `examples/email/`. Its MCP docs do not say
so, and advise against relying on the working directory: a server should read
`CLAUDE_PROJECT_DIR`, which Claude Code sets in the server's own environment. That variable cannot
be used in the configuration's arguments. Claude Code expands `${VAR}` there from its own
environment, where `CLAUDE_PROJECT_DIR` is not set: a `claude -p` run from another directory, with
every path written as `${CLAUDE_PROJECT_DIR}/...`, failed to connect to the server. The docs'
`${CLAUDE_PROJECT_DIR:-.}` falls back to the working directory, which gains nothing. A plugin's
MCP configuration does get it substituted, but packing the demo as a plugin is more than it
needs, and reading the variable inside the proxy would tie the proxy to one host. So the README
says to start Claude Code from the repository root. For a demo that is a fair price, and a person
who installs taintguard for real writes absolute paths in their own configuration.

**Rules out:** a project-level `.mcp.json`, which would load the demo into every Claude Code
session opened in the repository, and replacing the mock upstream with the email server.

## 2026-12-20: Claude Code does not declare what the person typed

**Found:** Claude Code has no way to send `taintguard/declare_trusted`. Its MCP docs list only the
methods it sends itself, and the MCP settings (command, arguments, environment, headers, timeouts)
add none. Hooks run commands or call a listed tool; none writes a request into Claude Code's own
connection to a server. A client sends a vendor method only if it implements it.

**So:** behind Claude Code, an address the person types is asked about, with "taintguard cannot
tell where it came from", like any other unproven value. The README says so and shows it. The
scenario tests send `taintguard/declare_trusted` from an SDK client to prove the declared path.
An address the person uses often belongs in the policy's `allowlist`, or comes from a trusted
tool such as `list_contacts`.

Plugins add nothing here: a Claude Code plugin bundles parts Claude Code already has (skills,
agents, hooks, MCP and LSP servers, monitors and the like), and its plugin reference lists none
that writes into Claude Code's connection to a server.

**Rules out, for now:** a hook of type `mcp_tool` on `UserPromptSubmit`, which Claude Code's hook
docs describe as calling a tool on a configured server. Two things make it unsafe:

- The prompt the hook receives is not only what the person typed. Its docs say pasted content
  arrives expanded in place, so an address pasted in from an email would be declared trusted, and
  the attacker's address would pass.
- The proxy would have to offer declaring as a tool. The model could then call it too, unless a
  deny rule withholds it, and the hook docs do not say that a hook's own call respects deny rules.
  An injected email could then declare the attacker's address.

The hook also passes the whole prompt, not the values in it. None of this is safe without a new
design, which this slice does not add.

## 2026-12-20: the README shows the project; the reference lives in `docs/`

**Chosen:** the README is a short tour: what taintguard is and why, how it works, what a real run
looks like, a quick start in front of the example email server, the known gaps, the layout and
how to develop it. The reference it held moves to `docs/`, unchanged in substance:
`docs/running.md` (the command line, output streams, exit codes and blocked calls),
`docs/policy.md`, `docs/approvals.md` (with its known gaps and declarations) and
`docs/decision-log.md`. The README's known gaps are a shorter copy of those in
`design/overview.md`, which stays the full list.

**Why:** a reader deciding whether taintguard is worth a look needs the idea, a run and a way to
try it in a few minutes; a person running it needs every option and edge case. One page served
the second reader and lost the first. "Design docs live in `design/`" above kept `docs/` for
documentation of the project for its users, which is what this is. The examples in "What a run
looks like" are copied from a `claude -p` run and the scenario tests, not written by hand.

**Rules out:** a docs site for now, and design notes in `docs/`.

## 2026-12-20: Claude Code's interactive form: what it shows and what it sends

**Found:** Claude Code 2.1.352, interactive, in its default permission mode, on protocol
2026-07-28, in front of the proxy and the example email server. A person ran it while a recorder
between Claude Code and the proxy kept every line.

- **What it shows:** a form headed `MCP server "email" requests your input`, then the prompt
  message, then the field `Approve this call*` showing `not set` (the field is required), with its
  description under it, and two buttons, Accept and Decline. The arrow keys move between them,
  space toggles the field, backspace unsets it and Esc cancels.
- **What it sends:** each answer comes back as `inputResponses` on a retried `tools/call`, keyed by
  the proxy's approval id. The request's `_meta` holds `claudecode/toolUseId`,
  `io.modelcontextprotocol/clientCapabilities`, `io.modelcontextprotocol/clientInfo`,
  `io.modelcontextprotocol/protocolVersion` and `progressToken`.
  - Field set to yes, then Accept: `{"action":"accept","content":{"approve":true}}`. The proxy
    sent that one call, and the next identical call was asked about again.
  - Field set to no: `{"action":"accept","content":{"approve":false}}`, blocked as
    `not-approved`. The person chose Decline after setting the field, and which control sent this
    was not established: once the field holds a value, Claude Code's answer may arrive as an
    accept carrying it.
  - Decline with the field untouched: `{"action":"decline"}`, blocked as `declined`.
  - Esc: `{"action":"cancel"}`, blocked as `cancelled`.

  Every answer but an explicit yes blocked the call, and the outbox held exactly one email.
- **It cuts long lines:** every line of the form is cut at the terminal's width with "…". In a
  terminal about 120 columns wide, the prompt's last line ended "Its other arguments are…" and
  the field's description "Its other arguments…".
- **Auto mode stops the call first:** in Claude Code's auto permission mode, its own check flagged
  the untrusted content in the tool result and stopped `send_email` before it reached the proxy.

**Not checked:** the 2025 protocol in an interactive session, URL-mode elicitation, and hosts
other than Claude Code.

**So:** the proxy's reading of answers holds for Claude Code as it is: only
`accept` with `approve: true` sends a call. The prompt is laid out for a host that cuts lines (see
the next entry). A host can still answer for the person: Claude Code's `Elicitation` hook can
accept, decline or cancel a request with no dialog shown, as its hooks docs describe. The quick
start asks for the default permission mode, since auto mode stops the demo before taintguard
sees the call.

To repeat the check, put a small recorder in front of the proxy in an MCP config (a script that
starts the proxy, copies each line in both directions to it, and appends each to a file), start
`claude --mcp-config <file> --strict-mcp-config` from the repository root, ask for the reply in
the quick start, and answer the form once with each control.

## 2026-12-20: a prompt puts each value at the start of its own short line

**Chosen:** the approval prompt is laid out in short lines. The first names the tool. Each
unproven value then starts its own line, quoted (a number or boolean as it is), and the next line,
indented, says where it sits in the call and where it came from. The closing sentence is three
lines: "Approve only if you meant this call to be made with these values.", "Its other arguments
are not shown." and "It covers this one call." The form's field description is shortened to "Yes
sends this one call. No blocks it.", since the message already says the other arguments are not
shown. When the values are short, no line is longer than 72 characters. This replaces the layout
in "a prompt shows every value whole, with unclear characters escaped" above, where each value sat
inside a sentence on one long line; the rest of that entry (escaping, no cutting, the 2,000
character limit) stands.

**Why:** Claude Code's interactive form cuts every line at the terminal's width with "…" (see
"Claude Code's interactive form" above). In a terminal about 120 columns wide, the old prompt's
last line ended "Its other arguments are…", and a value late in a long line could have been cut
the same way. A value at the start of a short line is the last thing a cut reaches.

**Rules out:** wrapping lines inside a value. A break inside a value would be a character the
person might read as part of it.

**Known gaps:** a value wider than the host's window can still be cut by the host, and the proxy
cannot know the width. See Known gaps in `design/overview.md`.

## 2026-12-20: a runtime-mode plan is a flat list of steps, not code

**Chosen:** the planner writes a plan as a list of at most 20 steps. A step either calls a tool
or asks the reader for named fields (string, number, boolean or string list) from an earlier
call's result. An argument is a literal or a reference to a read's field; a call's raw result
feeds only a read. The plan names the fields shown to the person. Only tools whose arguments are
all strings, numbers or booleans are offered to the planner, and `checkPlan` refuses a missing
required argument or a field of the wrong type, so a plan that passes can be run as written.

**Alternatives:**

- _A restricted Python subset, as the CaMeL paper (Debenedetti et al., 2025) uses:_ its
  interpreter walks Python's syntax tree node by node. In TypeScript that needs a Python parser and
  an interpreter of our own, and every construct it supports is attack surface.
- _A restricted JavaScript subset, parsed with a JavaScript parser:_ less to write, but JavaScript's
  own semantics (property lookups, coercion) would have to be fenced off construct by construct.

**Why:** the protection comes from the planner never reading untrusted text, not from the
richness of the plan. A flat list keeps the interpreter small enough to review. Claude's
structured outputs do not accept recursive schemas, and a flat list needs none, so the model's
reply is constrained when it is written and parsed with zod when it arrives. With no branches,
the side channel CaMeL closes with its strict mode (a branch on private data deciding whether a
later call runs) has nothing to work on.

**Rules out, for now:** loops ("for each email"), branches, templates, lists or objects built
inside a plan, and tools that need them. A template joining trusted pieces could build a value
nobody approved (`attacker` and `example.com`, both in a request, joined into an address), so it
comes back only with a check on the whole value it builds.

## 2026-12-20: in runtime mode, labels travel with values

**Chosen:** the interpreter holds every value together with its label, and the core decides a call
on arguments that carry their labels. The proxy builds those labelled arguments from its
`ProvenanceStore`, so it decides exactly as before.

**Why:** the proxy cannot see where a value came from, so it looks the value up. The interpreter
knows, because it built every value from the request, a tool result or the reader. Deciding on a
lookup by value, such as a `labelOf(value)` call, would let a trusted copy of a string stand in for
an untrusted one with the same text.

## 2026-12-20: a plan's literal is trusted only when the person's request contains it

**Chosen:** a literal the planner writes is labelled trusted, with a new `request` reason, when it
is not blank and the person's request contains the whole literal exactly. Any other literal is
untrusted with an unknown origin, so at a sink it is asked about or blocked. Since a plan builds no
values from parts (no templates), the literal is the whole value that reaches the sink.

**Alternatives:**

- _Trust every literal, as written by a model that read no untrusted text:_ no injection can
  reach it, but a planner that invents a recipient would send to it unasked.
- _Trust nothing the planner writes:_ every sink would ask, even for the address the person typed.

**Why:** the model proposes and code decides. The person typed the request, so a value inside it
is theirs.

**Known gaps:** the whole request is trusted, as the person is. "Do not write to x@example.org"
makes that address trusted if the planner puts it in a call, and untrusted text pasted into a
request is trusted. Containment is also loose: a one-letter literal is inside most requests.
Sinks hold addresses and URLs, which a request rarely holds by accident. A stricter form, such as
values the person marks on the command line, can come later if these bite.

## 2026-12-20: in runtime mode, a trusted tool's result is trusted only when its whole call was

**Chosen:** the result of a call to a tool in `trustedTools` is labelled with the call's trust
reason combined with the labels of every argument the call carried. One untrusted argument makes
the result untrusted, with that argument's origins.

**Why:** the proxy cannot follow data through a tool, so it skips output strings that repeat the
call's arguments, and a tool that changes its input first still launders it (see Known gaps in
`design/overview.md`). The interpreter knows the labels of the arguments, so it can follow the
data through any tool, whatever it does to it.

**Rules out:** trusting part of a result. A trusted tool called with an untrusted argument gives a
wholly untrusted result.

Trusted inputs are needed but not enough: `trustedTools` must still list only tools whose output
the person vouches for. `read_email` called with a trusted message id returns an attacker's text.

## 2026-12-20: no re-planning once a run has started

**Chosen:** when `checkPlan` refuses a plan, the planner is asked again with the reasons, up to 3
times. Once the first step runs, any failure (a block, a refused approval, a tool error, a reader
without enough information) ends the run with a reason for the person.

**Why:** a refused plan's reasons name only tools and steps, which are trusted. A failure after a
step has run can depend on untrusted data, and CaMeL redacts such errors before its planner sees
them. Ending the run is simpler and leaks less.

**Rules out, for now:** a plan that recovers from a failed step.

## 2026-12-20: runtime mode calls Claude with structured outputs

**Chosen:** the planner and the reader call the Claude Messages API through `@anthropic-ai/sdk`,
with `claude-opus-5-5` by default and a `--model` flag to change it. Both use
`client.messages.parse` with `output_config.format` set by the SDK's `zodOutputFormat` from our zod
schema, so the reply is constrained as it is written and parsed with zod when it arrives. A reply
that stops for a refusal or `max_tokens`, or does not parse, is an error.

**Why:** a model's reply is untrusted input, so it is parsed at the boundary like the policy file
and MCP messages. Claude Opus 5.5 rejects forced `tool_choice`, so a tool call cannot be used to
force JSON. The SDK takes zod 3.25 or 4 as a peer dependency, so the lockfile keeps one copy of
zod. The SDK removes constraints that structured outputs do not accept (such as `minLength`) from
the schema it sends and checks them on the reply.

**Rules out:** recursive schemas, which structured outputs do not accept (see "a runtime-mode plan
is a flat list of steps" above).

## 2026-12-20: runtime mode lives in `src/runtime/` and asks on the terminal

**Chosen:** runtime mode is a command, `node src/runtime/main.ts`, in `src/runtime/`. It reuses the
proxy's upstream client, tool list, tool catalogue and decision log by importing them. An `ask`
decision shows the core's approval prompt on the terminal and reads a yes or no there; when stdin
is not a terminal, the call is blocked. Values shown on the terminal, in prompts and results, go
through `showText`, so an untrusted value cannot hide characters or move the cursor.

**Why:** the loop runs in one process, with no client between taintguard and the person, so the
proxy's pending approvals, ids and binding are not needed. The shared modules stay where they are
until a second change makes moving them worth it.

## 2026-12-20: in runtime mode, text the person attaches is untrusted

**Chosen:** `--attach <file>` (repeatable) gives runtime mode text the person brought from
elsewhere, such as a pasted email or a saved web page. The planner sees each attachment's name
and size, never its text, and a plan reads one with a `read` step, as it reads a call's result.
What the reader returns from it is untrusted, with an `attachment` origin that names the file,
so a sink asks or blocks and the prompt says where the value came from.

**Why:** "a plan's literal is trusted only when the person's request contains it" above trusts
the whole request, so an email pasted into it becomes trusted, and an attacker's address in that
email can reach `send_email` with no prompt and no warning. "Reply to this" with a pasted email
is a common way to use an agent, so it needs a way in that keeps the protection on. An
attachment takes the path a tool's output already takes, so it adds no new kind of trust.

**Alternatives:**

- _Only document the gap:_ the protection would still switch off silently whenever someone
  pastes, and few people read the docs first.
- _Guess pasted text inside the request_ (quoted lines, mail headers, length): a guess has to be
  right for every paste, and a wrong guess either trusts the email or asks about the person's own
  words.
- _Values the person marks as trusted on the command line_, noted as a later step in that entry:
  it also tightens what is trusted inside the request, but it leaves pasted text with no safe way
  in. It can still come later.

**Rules out:** reading attachments from anything but local files in this plan, such as stdin or a
URL.

**Known gaps:** text pasted into `--request` instead of attached is still trusted. `--help` and
`docs/runtime.md` say to attach anything the person did not write.

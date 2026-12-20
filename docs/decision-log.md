# The decision log

What the proxy records about each decision, and when a record can be relied on. The log goes to
stderr, or to a file with `--decision-log <file>` (see [running the proxy](running.md)).

One JSON line per decision, each with `time` and `kind`:

- `started`: the policy file and how many tools and allowlist values it covers;
- `call`: the call number and tool, the `decision` (`allow`, `ask` or `block`), the `outcome`
  (`allowed`, written just before the call is sent, `asked`, written before the person is asked, or
  `blocked`), the reason the agent was told, and each value checked with its label. The arguments
  are those the SDK parsed: a top-level `__proto__` key is dropped before the proxy sees it. A call
  that was asked, or approved or refused by an answer, has `approval`: its `id` and the call it was
  `asked` for. A call blocked before anyone was asked has `approvalProblem`: `host-cannot-ask`,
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

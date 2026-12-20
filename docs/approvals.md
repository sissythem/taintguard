# Approvals

How the proxy asks a person to approve a call, what the answer can do, and the limits of asking.
The sinks that ask are set in [the policy file](policy.md).

When a sink says `ask`, the proxy asks the person instead of blocking. The host shows a form
(MCP form elicitation) with the message and one required yes-or-no field, "Approve this call",
whose description reads "Yes sends this one call. No blocks it.":

```text
taintguard: a call to "send_email" needs your approval.
- "attacker@example.com"
  is in the argument "to"; it came from the output of "read_email".
Approve only if you meant this call to be made with these values.
Its other arguments are not shown.
It covers this one call.
```

Each unproven value starts its own line, quoted, with where it sits in the call and where it came
from on the next line. Every line is short when the values are, because a host may cut a long
line at the edge of its window.

- Only an accept with "Approve this call" set to yes sends the call. On the 2026-07-28 protocol,
  no, decline, cancel, or an answer of any other shape blocks it, and the reason says which. On
  the 2025 protocol the SDK carries the question and the answer; see "Known gaps in approvals"
  below.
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

## In Claude Code

Checked with Claude Code 2.1.352 in an interactive session, on the 2026-07-28 protocol. It shows
the form under the heading `MCP server "email" requests your input` (the server's name from the
MCP configuration), then the message, then the field `Approve this call*` as `not set`, with its
description, and the buttons Accept and Decline. Space toggles the field and Esc cancels. The
answers it sent, and what the proxy did:

| The person                         | Claude Code sends                                 | The call                |
| ---------------------------------- | ------------------------------------------------- | ----------------------- |
| sets the field to yes, then Accept | `{"action":"accept","content":{"approve":true}}`  | sent, this once         |
| sets the field to no, then Decline | `{"action":"accept","content":{"approve":false}}` | blocked, `not-approved` |
| Decline, with the field untouched  | `{"action":"decline"}`                            | blocked, `declined`     |
| Esc                                | `{"action":"cancel"}`                             | blocked, `cancelled`    |

Once the field holds a value, Claude Code's answer may arrive as an accept that carries it, even
after Decline; either way, only `approve: true` sends the call. Claude Code cuts each line at the
terminal's width, and in its auto permission mode its own check may stop the call before it
reaches the proxy. Under `claude -p` it cancels every form, so every asked call is blocked.

## Known gaps in approvals

- **The person approves more than they see.** The prompt shows only the values that need approval.
  Approving sends the whole call, other arguments such as an email body included. The prompt says
  so.
- **A host can approve for the person.** The proxy sees the answer, not who gave it. A host set to
  approve everything, or a person who approves without reading, lets the call through. Claude
  Code's `Elicitation` hook can answer a form for the person, with no dialog shown.
- **A host may cut a long line.** Claude Code cuts each line of the form at the width of the
  terminal, with "…". The prompt keeps its lines short and starts each value on its own line, so
  a cut falls on the words around a value, but a value wider than the host's window can still be
  cut. The approval is bound to the whole value either way.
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

## Declaring what the person typed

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
and not blank. The answer is an empty result, and each value is then trusted at every sink. Bad
params get error `-32602` and nothing is trusted. A host that does not declare values stays safe,
but more calls are asked about or blocked.

Claude Code does not send this request: none of its settings, hooks or plugin parts writes a
vendor request into its connection to a server. Behind Claude Code, an address the person types is
asked about like any other unproven value, and the prompt says taintguard cannot tell where it
came from. To trust an address up front, put it in the policy's `allowlist`, or let a trusted tool
such as a contact list return it. `design/decisions.md` ("Claude Code does not declare what the
person typed") has the details.

# The policy file

The policy says which tool arguments untrusted text must not reach. The proxy reads it at start-up
from `--policy <file>`. An invented example for an email server (the quick start runs a working
one, `examples/email/policy.yaml`):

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
says (see [approvals](approvals.md)). When one call has both, `block` wins.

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

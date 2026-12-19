// The policy file: its schema, and `parsePolicy`, which turns its text into a `Policy` or a
// `PolicyError` listing everything wrong with it. It checks the file on its own; whether its
// tools and arguments exist is for `checkPolicyAgainstTools`, once the upstream server has listed
// them.
//
// Every mapping is strict, because in a security policy a misspelt key that is silently ignored
// (`whenUnprovn: ask`, `trustedTool:`) changes what is guarded. Each message says what to write
// instead, since the person reading it is fixing the file.
import { z } from "zod";
import type { Sink } from "../core/decision.ts";
import { isNonEmpty } from "../core/non-empty.ts";
import { PolicyError, type Problem, problemsFrom } from "./policy-error.ts";
import { parseYaml } from "./yaml-document.ts";

/**
 * A policy, as read from its file: which tools are sources of untrusted text, which tool
 * arguments are sinks, which tools are trusted, and which values are trusted everywhere.
 */
export interface Policy {
  /**
   * Tools whose output is recorded so a block can say where a value came from. Every output is
   * untrusted unless proven trusted; listing a tool here only adds that explanation.
   */
  readonly sources: readonly string[];
  /** Tool arguments that only proven-trusted values may reach without a person's approval. */
  readonly sinks: readonly Sink[];
  /** Tools whose output is trusted: the person controls it, and it does not repeat its input. */
  readonly trustedTools: readonly string[];
  /** Values trusted at every sink, such as the person's own address. */
  readonly allowlist: readonly string[];
}

/**
 * Parses a policy from YAML text. `file` names the file in every message, so a person can find
 * what to fix. It throws a `PolicyError` on a YAML problem, a schema problem, or two entries that
 * contradict or repeat each other.
 */
export function parsePolicy(text: string, file: string): Policy {
  const data = parseYaml(text, file);
  const policy = matchSchema(data, file);
  rejectConflicts(policy, file);
  return policy;
}

// The sink entry is checked against the core's `Sink` type with `z.toZod`, which demands the two
// types be equal, so a change to `Sink` fails `tsc` here until the schema matches. `satisfies
// z.ZodType<Sink>` would miss a new `whenUnproven` choice or a new optional field. The whole
// policy is checked against `Policy` the same way, so its documented fields stay the contract.

const toolName = z
  .string({ error: (issue) => expected("a tool name", issue.input) })
  .min(1, "must not be empty; write the tool's name as the upstream server lists it");

const sinkSchema = z.toZod<Sink>()(
  strictMapping({
    tool: toolName,
    argument: z
      .string({ error: (issue) => expected("an argument name", issue.input) })
      .min(1, "must not be empty; write the argument's name as the tool's input schema lists it"),
    whenUnproven: z.enum(["ask", "block"], {
      error: (issue) => expected('"ask" or "block"', issue.input),
    }),
  }).readonly(),
);

// Blank counts spaces and invisible characters such as the zero-width space, which `trim` keeps.
const blankCharacters = /[\s\p{Default_Ignorable_Code_Point}]/gu;

const allowlistValue = z
  .string({ error: (issue) => expected("text", issue.input) })
  .refine(
    (value) => value.replace(blankCharacters, "") !== "",
    "must not be blank, because a blank value would be trusted at every sink",
  );

// `sinks` is required and may not be empty, because a policy with no sinks guards nothing. The
// other lists may be left out, which only makes the policy stricter (fewer trusted tools or
// values) or its explanations shorter (fewer sources).
const policySchema = z.toZod<Policy>()(
  strictMapping({
    sources: listOf(toolName).default([]),
    sinks: listOf(sinkSchema).check(
      z.minLength(1, "must list at least one sink; a policy with no sinks guards nothing"),
    ),
    trustedTools: listOf(toolName).default([]),
    allowlist: listOf(allowlistValue).default([]),
  }).readonly(),
);

function matchSchema(data: unknown, file: string): Policy {
  const result = policySchema.safeParse(data);
  if (!result.success) {
    throw new PolicyError(file, problemsFrom(result.error));
  }
  return result.data;
}

/**
 * Rejects entries that the schema allows one at a time but not together. A repeated entry is
 * harmless on its own, but it is usually a copy that was meant to be edited, so it is refused
 * rather than guessed at.
 */
function rejectConflicts(policy: Policy, file: string): void {
  const problems = [
    ...repeatedEntries(policy.sources, "sources", sameText),
    ...repeatedEntries(policy.trustedTools, "trustedTools", sameText),
    ...repeatedEntries(policy.allowlist, "allowlist", sameText),
    ...repeatedEntries(policy.sinks, "sinks", sameSink),
    ...trustedToolsAlsoListed(policy),
  ];
  if (isNonEmpty(problems)) {
    throw new PolicyError(file, problems);
  }
}

/** How to tell two entries of a list are the same, and how to name one in a message. */
interface Identity<Entry> {
  readonly keyOf: (entry: Entry) => string;
  readonly describe: (entry: Entry) => string;
}

const sameText: Identity<string> = {
  keyOf: (text) => text,
  describe: (text) => JSON.stringify(text),
};

/**
 * Two sinks on the same tool argument are the same sink, whatever each says about approval: the
 * policy would otherwise have to choose between them. The key is JSON, so a tool and argument
 * cannot run together into another pair's key.
 */
const sameSink: Identity<Sink> = {
  keyOf: (sink) => JSON.stringify([sink.tool, sink.argument]),
  describe: (sink) => `the sink ${sink.tool}.${sink.argument}`,
};

function repeatedEntries<Entry>(
  entries: readonly Entry[],
  list: string,
  identity: Identity<Entry>,
): Problem[] {
  const firstIndex = new Map<string, number>();
  const problems: Problem[] = [];
  entries.forEach((entry, index) => {
    const key = identity.keyOf(entry);
    const earlier = firstIndex.get(key);
    if (earlier === undefined) {
      firstIndex.set(key, index);
      return;
    }
    problems.push({
      path: [list, index],
      message: `${identity.describe(entry)} is already listed at ${list}[${earlier}]; keep one`,
    });
  });
  return problems;
}

/**
 * A trusted tool may not also be a source or have a sink. A source's output is untrusted, and the
 * policy will not pick one of the two. A tool with a sink often repeats its arguments in its
 * output (a sent email echoes its recipient), so trusting that output would turn an unproven value
 * into a trusted one on its way back.
 */
function trustedToolsAlsoListed(policy: Policy): Problem[] {
  const sources = new Set(policy.sources);
  const sinkTools = new Set(policy.sinks.map((sink) => sink.tool));
  return policy.trustedTools.flatMap((tool, index): Problem[] => {
    const path = ["trustedTools", index];
    const name = JSON.stringify(tool);
    if (sources.has(tool)) {
      return [
        {
          path,
          message: `${name} is also in sources; a tool's output is either untrusted or trusted, so remove it from one`,
        },
      ];
    }
    if (sinkTools.has(tool)) {
      return [
        {
          path,
          message: `${name} has a sink; its output can repeat the values sent to it, so it cannot be trusted`,
        },
      ];
    }
    return [];
  });
}

function strictMapping<Shape extends z.core.$ZodLooseShape>(shape: Shape) {
  const keys = Object.keys(shape)
    .map((key) => JSON.stringify(key))
    .join(", ");
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `unknown key ${issue.keys.map((key) => JSON.stringify(key)).join(", ")}; the keys allowed here are ${keys}`
        : expected(`a mapping with the keys ${keys}`, issue.input),
  });
}

function listOf<Item extends z.ZodType>(item: Item) {
  return z.array(item, { error: (issue) => expected("a list", issue.input) }).readonly();
}

/** The message for a value of the wrong kind, or a missing one. */
function expected(what: string, input: unknown): string {
  if (input === undefined) {
    return `missing; add ${what}`;
  }
  const hint =
    typeof input === "number" || typeof input === "boolean"
      ? "; put it in quotes if it is meant as text"
      : "";
  return `must be ${what}, not ${describeValue(input)}${hint}`;
}

function describeValue(input: unknown): string {
  if (input === null) {
    return "empty (null)";
  }
  if (Array.isArray(input)) {
    return "a list";
  }
  if (typeof input === "object") {
    return "a mapping";
  }
  if (typeof input === "string") {
    return `the text ${JSON.stringify(input)}`;
  }
  return `the ${typeof input} ${String(input)}`;
}

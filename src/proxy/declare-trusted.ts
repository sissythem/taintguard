// `taintguard/declare_trusted`: a vendor request the host sends to declare values the person
// typed, such as the address in "email friend@example.org". It is the host's way to say a value
// came from the person, not from a tool, so it is allowed at every sink.
import { z } from "zod";
import { isBlank } from "../core/blank.ts";

export const declareTrustedMethod = "taintguard/declare_trusted";

/** The most values one request declares, and the longest value, in UTF-16 code units. */
export const declaredValueCountLimit = 100;
export const declaredValueLengthLimit = 4096;

const declaredValue = z
  .string()
  // `value.length`, not zod's `.max`, which counts an emoji as one character rather than two units.
  .refine(
    (value) => value.length <= declaredValueLengthLimit,
    `must be at most ${declaredValueLengthLimit} UTF-16 code units long`,
  )
  .refine(
    (value) => !isBlank(value),
    "must not be blank, because a blank value would pass every sink",
  );

/**
 * The request's params, parsed before anything is trusted: MCP messages are untrusted input until
 * a schema has checked them. Unknown keys are refused, so a misspelt `value` fails rather than
 * declaring nothing. `_meta` is allowed because the SDK passes it through to this schema.
 */
export const declareTrustedParams = z.strictObject({
  values: z
    .array(declaredValue)
    .min(1, "must list at least one value")
    .max(declaredValueCountLimit, `must list at most ${declaredValueCountLimit} values`),
  _meta: z.record(z.string(), z.unknown()).optional(),
});

/** The answer: an empty result once every value is recorded. */
export const declareTrustedResult = z.strictObject({});

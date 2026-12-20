// How the proxy asks a person through MCP and reads the answer: the form it sends, the schema the
// answer must fit, and whether the host can show a form at all. Everything here touches the SDK;
// the rules about what an answer means are in the core.
import {
  CLIENT_CAPABILITIES_META_KEY,
  type ElicitRequestFormParams,
  type InputRequiredResult,
  inputRequired,
  type Server,
  type ServerContext,
  type ServerOptions,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ApprovalAnswer } from "../core/approval-verdict.ts";
import type { PendingApprovalLimits } from "../core/pending-approvals.ts";

/**
 * At most 64 approvals wait for an answer at once, each for up to ten minutes from when it was
 * asked. `inputRequiredOptions` gives the SDK's wait for an answer on a 2025-era connection the
 * same ten minutes, but the SDK counts from when it sends the prompt and restarts on progress, so
 * it may wait longer than the approval lives; an answer that arrives after that is asked again.
 */
export const approvalLimits: PendingApprovalLimits = { capacity: 64, lifetimeMs: 10 * 60 * 1000 };

/**
 * The SDK's multi-round-trip settings, set outright rather than left to its defaults. On a
 * 2025-era connection its legacy shim sends the prompt as `elicitation/create` and waits up to
 * `roundTimeoutMs` for the answer; `maxRounds` (the SDK's default) bounds how often one request
 * may ask.
 */
export const inputRequiredOptions: NonNullable<ServerOptions["inputRequired"]> = {
  maxRounds: 8,
  roundTimeoutMs: approvalLimits.lifetimeMs,
  legacyShim: true,
};

/** The first protocol revision whose requests carry the client's capabilities themselves. */
const firstPerRequestRevision = "2026-07-28";

/**
 * The form: one explicit yes or no. A form with nothing to fill in could be accepted by reflex.
 * The prompt shows only the values that need approval, so the form says the rest are not shown.
 */
export const approvalForm: ElicitRequestFormParams["requestedSchema"] = {
  type: "object",
  properties: {
    approve: {
      type: "boolean",
      title: "Approve this call",
      description:
        "Yes sends this one call with the values above. Its other arguments are not shown. No blocks it.",
    },
  },
  required: ["approve"],
};

/**
 * An answer, parsed before anything is decided on it: the client may send anything. Only these
 * three shapes are answers to the form; an accepted form's `content` must hold exactly `approve`,
 * a boolean. Other fields beside `action` and `content` are allowed, as the protocol lets any
 * result carry `_meta`, and nothing is read from them.
 */
const approvalAnswerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), content: z.strictObject({ approve: z.boolean() }) }),
  z.object({ action: z.literal("decline") }),
  z.object({ action: z.literal("cancel") }),
]);

/** The part of the client's capabilities that says whether it can show a form. */
const elicitationDeclaration = z.object({
  elicitation: z.object({ form: z.unknown(), url: z.unknown() }).partial(),
});

/** The result that asks the person, keyed by the approval's id so the answer can name it. */
export function askForApproval(id: string, message: string): InputRequiredResult {
  return inputRequired({
    inputRequests: { [id]: inputRequired.elicit({ message, requestedSchema: approvalForm }) },
  });
}

/**
 * Every answer a `tools/call` request carries, by the id it names. An entry the SDK dropped
 * because it was not a bare response still names an id, so it counts, as an answer of the wrong
 * shape.
 */
export function readApprovalAnswers(
  request: ServerContext["mcpReq"],
): ReadonlyMap<string, ApprovalAnswer> {
  const answers = new Map<string, ApprovalAnswer>();
  for (const [id, response] of Object.entries(request.inputResponses ?? {})) {
    answers.set(id, parseAnswer(response));
  }
  for (const id of request.droppedInputResponseKeys ?? []) {
    answers.set(id, "wrong-shape");
  }
  return answers;
}

/**
 * Whether the host said it can show the person a form, by the same rule the SDK applies before it
 * sends one, so the proxy blocks with its own reason before the SDK would refuse the call. On a
 * 2026-07-28 connection the capabilities come with each request; on a 2025-era one, from the
 * `initialize` handshake. The SDK tells the two apart by the revision the connection negotiated.
 */
export function hostCanAskPerson(server: Server, context: ServerContext): boolean {
  return declaresFormElicitation(declaredCapabilities(server, context));
}

function parseAnswer(response: unknown): ApprovalAnswer {
  const parsed = approvalAnswerSchema.safeParse(response);
  if (!parsed.success) {
    return "wrong-shape";
  }
  switch (parsed.data.action) {
    case "accept":
      return parsed.data.content.approve ? "approved" : "not-approved";
    case "decline":
      return "declined";
    case "cancel":
      return "cancelled";
  }
}

function declaredCapabilities(server: Server, context: ServerContext): unknown {
  // Deprecated only in favour of reading the request's envelope, which is what the 2026-07-28
  // branch does; the SDK's own gate reads the same negotiated revision to choose between the two.
  const revision = server.getNegotiatedProtocolVersion();
  if (revision !== undefined && revision >= firstPerRequestRevision) {
    // The SDK 2.6.0 declarations type the envelope as `{}`, so it is read as a plain record.
    const envelope: Readonly<Record<string, unknown>> | undefined = context.mcpReq.envelope;
    return envelope?.[CLIENT_CAPABILITIES_META_KEY];
  }
  return server.getClientCapabilities();
}

/**
 * A form needs `elicitation.form`. A bare `elicitation: {}` counts too: before elicitation had
 * modes, that is how a client declared forms. One that names only `url` cannot show a form.
 */
function declaresFormElicitation(capabilities: unknown): boolean {
  const parsed = elicitationDeclaration.safeParse(capabilities);
  if (!parsed.success) {
    return false;
  }
  const { form, url } = parsed.data.elicitation;
  return form !== undefined || url === undefined;
}

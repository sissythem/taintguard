import type { Tool } from "@modelcontextprotocol/client";
import { describe, expect, it, vi } from "vitest";
import { parsePolicy } from "../../src/policy/policy.ts";
import { checkPolicyAgainstTools } from "../../src/policy/tool-check.ts";
import { DecisionLog, DecisionLogError } from "../../src/proxy/decision-log.ts";
import { type CallRequest, Interceptor } from "../../src/proxy/interceptor.ts";

const tools: readonly Tool[] = [
  {
    name: "send_message",
    inputSchema: {
      type: "object",
      properties: { to: { type: "string" }, cc: { type: "string" } },
    },
  },
  { name: "list_contacts", inputSchema: { type: "object" } },
];
const savedContact = "colleague@example.org";
const policyText = `
sinks:
  - { tool: send_message, argument: to, whenUnproven: block }
  - { tool: send_message, argument: cc, whenUnproven: ask }
trustedTools:
  - list_contacts
allowlist:
  - friend@example.org
`;

/** An interceptor whose decision log fails to write its `failingLine`th line, counted from 1. */
function interceptorWithFailingLog(failingLine: number) {
  const checked = checkPolicyAgainstTools(parsePolicy(policyText, "p.yaml"), tools, "p.yaml");
  let written = 0;
  const log = new DecisionLog(
    () => {
      written += 1;
      if (written === failingLine) {
        throw new Error("disk full");
      }
    },
    () => new Date(0),
    () => {},
  );
  const upstream = {
    request: vi.fn().mockResolvedValue({ content: [{ type: "text", text: savedContact }] }),
  };
  const interceptor = new Interceptor({
    checked,
    policyFile: "p.yaml",
    upstream,
    log,
    approvalSources: { now: () => 0, newId: () => "approval-1" },
  });
  return { interceptor, upstream };
}

/** A request with no approval answers, from a host that can ask the person. */
function plainRequest(): CallRequest {
  return { signal: AbortSignal.timeout(1000), answers: new Map(), hostCanAsk: true };
}

describe("an interceptor whose decision log cannot be written", () => {
  it("does not forward an allowed call it could not record", async () => {
    const { interceptor, upstream } = interceptorWithFailingLog(2);

    const call = interceptor.callTool("send_message", { to: "friend@example.org" }, plainRequest());

    await expect(call).rejects.toBeInstanceOf(DecisionLogError);
    expect(upstream.request).not.toHaveBeenCalled();
  });

  it("does not trust declared values it could not record", async () => {
    const { interceptor, upstream } = interceptorWithFailingLog(2);

    expect(() => interceptor.declareTrusted(["typed@example.org"])).toThrow(DecisionLogError);
    const result = await interceptor.callTool(
      "send_message",
      { to: "typed@example.org" },
      plainRequest(),
    );

    expect(result.isError).toBe(true);
    expect(upstream.request).not.toHaveBeenCalled();
  });

  it("does not trust a trusted tool's strings it could not record", async () => {
    // Line 1 is the start, line 2 the allowed call, line 3 what the trusted tool returned.
    const { interceptor, upstream } = interceptorWithFailingLog(3);

    await expect(interceptor.callTool("list_contacts", {}, plainRequest())).rejects.toBeInstanceOf(
      DecisionLogError,
    );
    const result = await interceptor.callTool("send_message", { to: savedContact }, plainRequest());

    expect(result.isError).toBe(true);
    expect(upstream.request).toHaveBeenCalledTimes(1);
  });

  it("does not forward an approved call it could not record", async () => {
    // Line 1 is the start, line 2 the ask, line 3 the answer, line 4 the approved call.
    const { interceptor, upstream } = interceptorWithFailingLog(4);
    const call = { to: "friend@example.org", cc: "attacker@example.com" };
    await interceptor.callTool("send_message", call, plainRequest());

    const retry = interceptor.callTool("send_message", call, {
      ...plainRequest(),
      answers: new Map([["approval-1", "approved"]]),
    });

    await expect(retry).rejects.toBeInstanceOf(DecisionLogError);
    expect(upstream.request).not.toHaveBeenCalled();
  });
});

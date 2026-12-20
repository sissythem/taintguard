import { describe, expect, it } from "vitest";
import { approvalPrompt, approvalPromptLimit } from "../../src/core/approval-prompt.ts";
import { type CallDecision, decideCall, type ToolGuard } from "../../src/core/call-decision.ts";
import { ProvenanceStore } from "../../src/core/provenance-store.ts";

const readInbox = { tool: "read_inbox", call: 3 };
const sendMessage: ToolGuard = {
  tool: "send_message",
  sinks: [{ tool: "send_message", argument: "cc", whenUnproven: "ask" }],
  declaredArguments: new Set(["cc"]),
};

function askAbout(cc: unknown, inbox = "Nothing here."): CallDecision {
  const store = new ProvenanceStore({ untrustedCharacterLimit: 100_000 });
  store.recordUntrustedOutput({ call: readInbox, text: inbox });
  return decideCall(store, sendMessage, { cc });
}

describe("approvalPrompt", () => {
  it("names the tool, the argument, each unproven value and where it came from", () => {
    const decision = askAbout(["attacker@example.com", "spy@example.net"], "attacker@example.com");

    expect(approvalPrompt("send_message", decision)).toEqual({
      kind: "shown",
      message: [
        'taintguard: a call to "send_message" needs your approval.',
        '- "attacker@example.com"',
        '  is the value at "cc[0]"; it came from the output of "read_inbox".',
        '- "spy@example.net"',
        '  is the value at "cc[1]"; taintguard cannot tell where it came from.',
        "Approve only if you meant this call to be made with these values.",
        "Its other arguments are not shown.",
        "It covers this one call.",
      ].join("\n"),
    });
  });

  it("names a number and a key, with the value first on its line", () => {
    const prompt = approvalPrompt("send_message", askAbout({ "spy@example.net": 12345 }));

    expect(prompt.kind === "shown" && prompt.message.split("\n").slice(1, 5)).toEqual([
      '- "spy@example.net"',
      '  is a key at "cc.spy@example.net"; taintguard cannot tell where it came from.',
      "- 12345",
      '  is a number at "cc.spy@example.net"; taintguard cannot tell where it came from.',
    ]);
  });

  // A host may cut a long line at the edge of its window, so the prompt keeps every line short
  // enough for a narrow one, and a value always starts its line, so a cut can only hide the words
  // after it.
  it("keeps every line within 72 characters when the values are short", () => {
    const prompt = approvalPrompt("send_message", askAbout("attacker@example.com"));

    const lines = prompt.kind === "shown" ? prompt.message.split("\n") : [];
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.filter((line) => line.length > 72)).toEqual([]);
  });

  it("shows invisible and direction-changing characters as escapes", () => {
    const prompt = approvalPrompt("send_message", askAbout("friend\u200B@example.org\u202E"));

    expect(prompt).toMatchObject({ kind: "shown" });
    expect(prompt.kind === "shown" && prompt.message).toContain(
      '"friend\\u{200b}@example.org\\u{202e}"',
    );
  });

  it("shows a long value whole rather than cut short", () => {
    const longValue = `${"a".repeat(300)}@example.com`;

    const prompt = approvalPrompt("send_message", askAbout(longValue));

    expect(prompt.kind === "shown" && prompt.message).toContain(JSON.stringify(longValue));
  });

  it("refuses to show a prompt longer than the limit, rather than cut a value", () => {
    const prompt = approvalPrompt("send_message", askAbout("a".repeat(approvalPromptLimit)));

    expect(prompt).toEqual({ kind: "too-long", characters: expect.any(Number) });
    expect(prompt.kind === "too-long" && prompt.characters).toBeGreaterThan(approvalPromptLimit);
  });

  it("asks with a prompt of exactly the limit, and blocks one character over it", () => {
    const lengthFor = (value: string) => {
      const prompt = approvalPrompt("send_message", askAbout(value));
      return prompt.kind === "shown" ? prompt.message.length : prompt.characters;
    };
    const fitting = "a".repeat(approvalPromptLimit - lengthFor(""));

    expect(approvalPrompt("send_message", askAbout(fitting))).toMatchObject({ kind: "shown" });
    expect(lengthFor(fitting)).toBe(approvalPromptLimit);
    expect(approvalPrompt("send_message", askAbout(`${fitting}a`))).toEqual({
      kind: "too-long",
      characters: approvalPromptLimit + 1,
    });
  });
});

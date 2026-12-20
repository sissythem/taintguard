import { describe, expect, it } from "vitest";
import { bindCall, bindingDepthLimit } from "../../src/core/call-binding.ts";

function keyOf(tool: string, callArguments: Record<string, unknown>): string {
  const binding = bindCall(tool, callArguments);
  if (binding.kind !== "bound") {
    throw new Error(`expected the call to bind: ${binding.problem}`);
  }
  return binding.key;
}

const call = {
  to: "friend@example.org",
  cc: "attacker@example.com",
  meta: { b: 1, a: [true, null] },
};

describe("bindCall", () => {
  it("binds the same call the same, whatever order its keys came in", () => {
    const reordered = { meta: { a: [true, null], b: 1 }, cc: call.cc, to: call.to };

    expect(keyOf("send_message", reordered)).toBe(keyOf("send_message", call));
  });

  it("binds numbers as parsed, so 1.0 and 1 are the same", () => {
    expect(keyOf("pay", JSON.parse('{"amount":1.0}'))).toBe(keyOf("pay", { amount: 1 }));
  });

  it.each([
    { change: "another tool", tool: "forward_message", args: call },
    {
      change: "a changed value",
      tool: "send_message",
      args: { ...call, cc: "other@evil.example" },
    },
    { change: "an extra argument", tool: "send_message", args: { ...call, subject: "Contract" } },
    { change: "a missing argument", tool: "send_message", args: { to: call.to, meta: call.meta } },
    {
      change: "a number for a string",
      tool: "send_message",
      args: { ...call, meta: { b: "1", a: [true, null] } },
    },
    {
      change: "a reordered list",
      tool: "send_message",
      args: { ...call, meta: { b: 1, a: [null, true] } },
    },
    {
      change: "a nested key renamed",
      tool: "send_message",
      args: { ...call, meta: { c: 1, a: [true, null] } },
    },
  ])("binds a call with $change differently", ({ tool, args }) => {
    expect(keyOf(tool, args)).not.toBe(keyOf("send_message", call));
  });

  it("keeps a nested `__proto__` key, which JSON parsing makes an ordinary key", () => {
    const withProto = JSON.parse('{"meta":{"__proto__":{"x":1}}}');

    expect(keyOf("t", withProto)).not.toBe(keyOf("t", { meta: {} }));
  });

  it("cannot bind arguments nested deeper than the limit", () => {
    let nested: unknown = "Contract";
    for (let depth = 0; depth <= bindingDepthLimit; depth += 1) {
      nested = [nested];
    }

    expect(bindCall("send_message", { subject: nested })).toEqual({
      kind: "unbindable",
      problem: `the arguments are nested more than ${bindingDepthLimit} levels deep`,
    });
  });

  it("cannot bind a number JSON could not carry, which would write as null", () => {
    expect(bindCall("pay", { amount: Number.NaN }).kind).toBe("unbindable");
  });
});

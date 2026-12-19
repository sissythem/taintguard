import { describe, expect, it } from "vitest";
import { combineLabels, trusted, untrusted } from "../../src/core/label.ts";

const typedByPerson = trusted({ kind: "declared-by-host" });
const fromEmail = untrusted({ kind: "tool-output", call: { tool: "read_email", call: 3 } });
const fromWebPage = untrusted({ kind: "tool-output", call: { tool: "fetch_page", call: 5 } });

describe("combineLabels", () => {
  it.each([
    { order: "untrusted first", first: fromEmail, second: typedByPerson },
    { order: "trusted first", first: typedByPerson, second: fromEmail },
  ])(
    "makes a value built from trusted and untrusted parts untrusted ($order)",
    ({ first, second }) => {
      const label = combineLabels(first, second);

      expect(label).toEqual(fromEmail);
    },
  );

  it("keeps every source of a value built from two untrusted outputs, each once", () => {
    const label = combineLabels(fromEmail, fromWebPage, fromEmail);

    expect(label).toEqual({
      kind: "untrusted",
      origins: [
        { kind: "tool-output", call: { tool: "read_email", call: 3 } },
        { kind: "tool-output", call: { tool: "fetch_page", call: 5 } },
      ],
    });
  });

  it("keeps a value built only from trusted parts trusted, with each reason", () => {
    const label = combineLabels(typedByPerson, trusted({ kind: "allowlist" }), typedByPerson);

    expect(label).toEqual({
      kind: "trusted",
      reasons: [{ kind: "declared-by-host" }, { kind: "allowlist" }],
    });
  });
});

import { describe, expect, it } from "vitest";
import { embeddedJsonDepthLimit, valueTexts } from "../../src/core/value-texts.ts";

describe("valueTexts", () => {
  it("lists strings, numbers and booleans as text, and leaves out null", () => {
    expect(valueTexts({ to: "a@example.org", n: 12, ok: false, none: null }, "values")).toEqual([
      "a@example.org",
      "12",
      "false",
    ]);
  });

  it("includes keys only when asked to", () => {
    expect(valueTexts({ to: "a@example.org" }, "keys-and-values")).toEqual(["to", "a@example.org"]);
  });

  it("splits a string that is JSON into the texts inside it, after the string itself", () => {
    expect(valueTexts('{"to":["a@example.org"]}', "values")).toEqual([
      '{"to":["a@example.org"]}',
      "a@example.org",
    ]);
  });

  it(`splits JSON inside JSON up to ${embeddedJsonDepthLimit} levels`, () => {
    let text = "a@example.org";
    for (let depth = 0; depth < embeddedJsonDepthLimit; depth += 1) {
      text = JSON.stringify(text);
    }

    expect(valueTexts(text, "values")).toContain("a@example.org");
  });

  it("throws on JSON nested one level deeper than the limit", () => {
    let text = "a@example.org";
    for (let depth = 0; depth <= embeddedJsonDepthLimit; depth += 1) {
      text = JSON.stringify(text);
    }

    expect(() => valueTexts(text, "values")).toThrow("JSON inside JSON");
  });
});

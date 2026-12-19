import { describe, expect, it } from "vitest";
import { selectTrustedStrings } from "../../src/core/trusted-output.ts";

const plantedAddress = "attacker@example.com";

describe("selectTrustedStrings", () => {
  it("trusts each string a trusted tool returned that its call did not send", () => {
    const selection = selectTrustedStrings(["friend@example.org", "colleague@example.org"], {
      query: "friends",
    });

    expect(selection).toEqual({
      kind: "selected",
      trusted: ["friend@example.org", "colleague@example.org"],
      echoes: [],
    });
  });

  it("does not trust an address a trusted tool only repeated from its arguments", () => {
    const selection = selectTrustedStrings([plantedAddress, "friend@example.org"], {
      message: plantedAddress,
    });

    expect(selection).toEqual({
      kind: "selected",
      trusted: ["friend@example.org"],
      echoes: [plantedAddress],
    });
  });

  it("does not trust a value that was sent as an argument's key, deep inside it", () => {
    const selection = selectTrustedStrings([plantedAddress], { filter: [{ [plantedAddress]: 1 }] });

    expect(selection).toMatchObject({ trusted: [], echoes: [plantedAddress] });
  });

  it("still trusts a value the call sent only in a different case, because trust is exact", () => {
    const selection = selectTrustedStrings(["friend@example.org"], { name: "FRIEND@EXAMPLE.ORG" });

    expect(selection).toMatchObject({ trusted: ["friend@example.org"] });
  });

  it.each(["", "  ", "\u200B", "\n\t"])("never trusts a blank string %j", (blank) => {
    expect(selectTrustedStrings([blank], {})).toEqual({
      kind: "selected",
      trusted: [],
      echoes: [],
    });
  });

  it("lists a string the output repeats only once", () => {
    expect(selectTrustedStrings(["a@example.org", "a@example.org"], {})).toMatchObject({
      trusted: ["a@example.org"],
    });
  });

  it("trusts nothing when the call's arguments cannot be walked", () => {
    let deep: unknown = plantedAddress;
    for (let depth = 0; depth < 100_000; depth += 1) {
      deep = [deep];
    }

    expect(selectTrustedStrings([plantedAddress], { message: deep })).toEqual({
      kind: "unchecked",
      problem: expect.any(String),
    });
  });
});

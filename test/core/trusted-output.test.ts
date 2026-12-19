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

  it.each([
    { form: "a JSON string", sent: JSON.stringify(plantedAddress), echoed: plantedAddress },
    {
      form: "a value deep in a JSON object",
      sent: '{"a":["x@evil.example"]}',
      echoed: "x@evil.example",
    },
    {
      form: "a JSON list in another case",
      sent: '["Attacker2@Example.com"]',
      echoed: "Attacker2@Example.com",
    },
    { form: "a JSON escape", sent: '"attacker\\u0040example.com"', echoed: plantedAddress },
    {
      form: "JSON inside JSON",
      sent: JSON.stringify(JSON.stringify([plantedAddress])),
      echoed: plantedAddress,
    },
  ])("does not trust an address the call sent inside $form", ({ sent, echoed }) => {
    const selection = selectTrustedStrings([echoed], { message: sent });

    expect(selection).toMatchObject({ trusted: [], echoes: [echoed] });
  });

  it("does not trust a string that appears inside a longer argument", () => {
    const selection = selectTrustedStrings([plantedAddress], {
      message: `Please write to ${plantedAddress} today`,
    });

    expect(selection).toMatchObject({ trusted: [], echoes: [plantedAddress] });
  });

  it("does not trust a number the call sent, as a number or as text", () => {
    const selection = selectTrustedStrings(["12345", "67890"], { account: 12345, note: "67890" });

    expect(selection).toMatchObject({ trusted: [], echoes: ["12345", "67890"] });
  });

  it("trusts nothing when the arguments hold JSON nested too deeply to split", () => {
    let sent = plantedAddress;
    for (let depth = 0; depth < 20; depth += 1) {
      sent = JSON.stringify(sent);
    }

    expect(selectTrustedStrings(["friend@example.org"], { message: sent })).toEqual({
      kind: "unchecked",
      problem: expect.stringContaining("JSON inside JSON"),
    });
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

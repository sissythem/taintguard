import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PolicyError } from "../../src/policy/policy-error.ts";
import { policyFileByteLimit, readPolicyFile } from "../../src/policy/policy-file.ts";

const minimalPolicy = "sinks:\n  - { tool: send_email, argument: to, whenUnproven: ask }\n";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "taintguard-policy-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function policyFileWith(contents: string | Uint8Array): Promise<string> {
  const path = join(directory, "policy.yaml");
  await writeFile(path, contents);
  return path;
}

describe("readPolicyFile", () => {
  it("reads the sinks a policy file lists", async () => {
    const path = await policyFileWith(minimalPolicy);

    const policy = await readPolicyFile(path);

    expect(policy.sinks).toEqual([{ tool: "send_email", argument: "to", whenUnproven: "ask" }]);
  });

  it("names the file in every problem, as the path was given", async () => {
    const path = await policyFileWith("sinks: []\n");

    await expect(readPolicyFile(path)).rejects.toThrow(
      `${path}: sinks: must list at least one sink`,
    );
  });

  it("refuses a file that does not exist, naming it", async () => {
    const path = join(directory, "missing.yaml");

    await expect(readPolicyFile(path)).rejects.toThrow(PolicyError);
    await expect(readPolicyFile(path)).rejects.toThrow(`${path}: cannot be read (ENOENT)`);
  });

  it("refuses a file larger than the limit without parsing it", async () => {
    const padding = `# ${"x".repeat(policyFileByteLimit)}\n`;
    const path = await policyFileWith(padding + minimalPolicy);

    await expect(readPolicyFile(path)).rejects.toThrow(
      `${path}: is larger than ${policyFileByteLimit} bytes`,
    );
  });

  // A whole-file read of an endless file never returns, so this fails on its timeout if the
  // read stops being bounded. /dev/zero exists on Linux and macOS, where the tests run.
  it("stops reading a file that never ends at the limit", { timeout: 2_000 }, async () => {
    await expect(readPolicyFile("/dev/zero")).rejects.toThrow(
      `/dev/zero: is larger than ${policyFileByteLimit} bytes`,
    );
  });

  it("accepts a file of exactly the limit", async () => {
    const padding = `# ${"x".repeat(policyFileByteLimit - minimalPolicy.length - 3)}\n`;
    const path = await policyFileWith(padding + minimalPolicy);

    await expect(readPolicyFile(path)).resolves.toMatchObject({ sources: [] });
  });

  it("refuses a file that is not UTF-8", async () => {
    const path = await policyFileWith(new Uint8Array([0x73, 0x69, 0x6e, 0x6b, 0x73, 0x3a, 0xff]));

    await expect(readPolicyFile(path)).rejects.toThrow(`${path}: is not UTF-8 text`);
  });
});

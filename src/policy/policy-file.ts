import { open } from "node:fs/promises";
import { type Policy, parsePolicy } from "./policy.ts";
import { PolicyError } from "./policy-error.ts";

/**
 * The largest policy file read, in bytes. A policy is a few dozen lines; the limit stops a wrong
 * path (a log file, a device such as `/dev/zero`) from being read into memory without end.
 */
export const policyFileByteLimit = 64 * 1024;

/**
 * Reads and parses a policy file. The path, as given, names the file in every message. It throws
 * a `PolicyError` when the file cannot be read, is larger than `policyFileByteLimit`, is not
 * UTF-8, or is not a valid policy.
 */
export async function readPolicyFile(path: string): Promise<Policy> {
  const text = await readText(path);
  return parsePolicy(text, path);
}

async function readText(path: string): Promise<string> {
  let bytes: Uint8Array;
  try {
    bytes = await readAtMost(path, policyFileByteLimit + 1);
  } catch (error) {
    throw new PolicyError(path, [{ path: [], message: `cannot be read (${errorCode(error)})` }], {
      cause: error,
    });
  }
  if (bytes.length > policyFileByteLimit) {
    throw new PolicyError(path, [
      {
        path: [],
        message: `is larger than ${policyFileByteLimit} bytes; check the path names the policy file`,
      },
    ]);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    throw new PolicyError(path, [{ path: [], message: "is not UTF-8 text; save it as UTF-8" }], {
      cause: error,
    });
  }
}

/** Reads up to `limit` bytes, so a file that never ends costs no more than the limit. */
async function readAtMost(path: string, limit: number): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const buffer = new Uint8Array(limit);
    let filled = 0;
    while (filled < limit) {
      const { bytesRead } = await handle.read(buffer, filled, limit - filled);
      if (bytesRead === 0) {
        break;
      }
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  } finally {
    await handle.close();
  }
}

/**
 * Node's code for a failed read, such as `ENOENT` or `EACCES`. Its message would repeat the path,
 * which the policy error already starts with; the full error stays as the `cause`.
 */
function errorCode(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "unknown error";
}

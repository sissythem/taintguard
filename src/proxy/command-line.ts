/** The upstream server the proxy starts: a command and its arguments. */
export interface UpstreamCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export const usage = "Usage: node src/proxy/main.ts -- <upstream command> [arguments...]";

/** The command line does not name an upstream server. */
export class UsageError extends Error {
  constructor(problem: string) {
    super(`${problem}\n${usage}`);
    this.name = "UsageError";
  }
}

/**
 * Reads the upstream command from everything after `--`. The separator keeps the upstream's own
 * flags apart from any flags the proxy takes later, such as a policy file.
 */
export function parseCommandLine(argv: readonly string[]): UpstreamCommand {
  const separator = argv.indexOf("--");
  if (separator === -1) {
    throw new UsageError("Missing `--` before the upstream command.");
  }
  if (separator > 0) {
    throw new UsageError(`Unknown option before \`--\`: ${argv[0]}`);
  }
  const [command, ...args] = argv.slice(separator + 1);
  if (command === undefined || command === "") {
    throw new UsageError("Missing the upstream command after `--`.");
  }
  return { command, args };
}

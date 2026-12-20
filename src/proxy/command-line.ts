/** The upstream server the proxy starts: a command and its arguments. */
export interface UpstreamCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** What the command line asks for. */
export interface ProxyOptions {
  /** The policy file. Required: a proxy without a policy would guard nothing. */
  readonly policyFile: string;
  /** The file the decision log is appended to, or `undefined` for stderr. */
  readonly decisionLogFile: string | undefined;
  readonly upstream: UpstreamCommand;
}

const usage =
  "Usage: node src/proxy/main.ts --policy <file> [--decision-log <file>] -- <upstream command> [arguments...]";

/** The command line is not one the proxy can run. */
export class UsageError extends Error {
  constructor(problem: string) {
    super(`${problem}\n${usage}`);
    this.name = "UsageError";
  }
}

/** The proxy's own options, each taking one value. */
const optionNames = ["--policy", "--decision-log"] as const;
type OptionName = (typeof optionNames)[number];

/**
 * Reads the proxy's options from before `--` and the upstream command from after it. Parsing is
 * strict, because a mistyped option that was ignored could start the proxy with no policy or with
 * the log somewhere unexpected: an unknown option, a repeated one, or one without a value is an
 * error.
 */
export function parseCommandLine(argv: readonly string[]): ProxyOptions {
  const separator = argv.indexOf("--");
  if (separator === -1) {
    throw new UsageError("Missing `--` before the upstream command.");
  }
  const options = readOptions(argv.slice(0, separator));
  const policyFile = options.get("--policy");
  if (policyFile === undefined) {
    throw new UsageError("Missing `--policy <file>`; the proxy does not run without a policy.");
  }
  return {
    policyFile,
    decisionLogFile: options.get("--decision-log"),
    upstream: readUpstreamCommand(argv.slice(separator + 1)),
  };
}

function readOptions(argv: readonly string[]): ReadonlyMap<OptionName, string> {
  const options = new Map<OptionName, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const name = optionNamed(argv[index]);
    if (options.has(name)) {
      throw new UsageError(`\`${name}\` is given more than once.`);
    }
    options.set(name, optionValue(name, argv[index + 1]));
  }
  return options;
}

function optionNamed(argument: string | undefined): OptionName {
  const name = optionNames.find((candidate) => candidate === argument);
  if (name === undefined) {
    throw new UsageError(`Unknown option before \`--\`: ${JSON.stringify(argument)}`);
  }
  return name;
}

/** A value that is missing, empty or looks like another option is refused, not taken as a file. */
function optionValue(name: OptionName, value: string | undefined): string {
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new UsageError(`\`${name}\` needs a file name after it.`);
  }
  return value;
}

function readUpstreamCommand(argv: readonly string[]): UpstreamCommand {
  const [command, ...args] = argv;
  if (command === undefined || command === "") {
    throw new UsageError("Missing the upstream command after `--`.");
  }
  return { command, args };
}

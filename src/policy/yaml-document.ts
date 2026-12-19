// Reads YAML text into plain data for the policy schema, refusing every YAML feature a policy has
// no use for. Each refused feature could make the file mean something other than what it appears
// to say, or cost far more to read than its size suggests.
import {
  type Document,
  type DocumentOptions,
  isAlias,
  isNode,
  isScalar,
  LineCounter,
  type ParseOptions,
  Parser,
  parseDocument,
  type SchemaOptions,
  visit,
  type YAMLError,
} from "yaml";
import { isNonEmpty } from "../core/non-empty.ts";
import { PolicyError, type Problem } from "./policy-error.ts";

const yamlOptions: ParseOptions & DocumentOptions & SchemaOptions = {
  // The YAML 1.2 core schema reads `no`, `on` and `yes` as text, where YAML 1.1 reads them as
  // booleans, and merge keys (`<<`) stay off, so `<<` is an ordinary key the schema rejects. Both
  // are set outright rather than left to follow the version, so a `%YAML 1.1` line cannot switch
  // them back on. Such a line is refused anyway (see `directives`), so the two guards cover for
  // each other and no single test can tell them apart.
  version: "1.2",
  schema: "core",
  merge: false,
  uniqueKeys: true,
  // A key that is a list or a mapping (`? [a]`) is an error, not a string made up by the parser.
  stringKeys: true,
  strict: true,
  // Positions come from the line counter instead, so a message stays on one line.
  prettyErrors: false,
};

/**
 * Library warnings for what `directives` and `refusedNodes` already refuse with a message of their
 * own, so the same line is not reported twice.
 */
const reportedElsewhere = new Set<string>(["BAD_DIRECTIVE", "TAG_RESOLVE_FAILED"]);

/** What the `!!` handle stands for, so a refused tag can be shown as it is usually typed. */
const standardTagPrefix = "tag:yaml.org,2002:";

/**
 * Parses one YAML document into plain data. It throws a `PolicyError` naming the line and column
 * of each syntax error, duplicate key, directive, tag, anchor or alias, and every one is reported,
 * not only the first.
 */
export function parseYaml(text: string, file: string): unknown {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { ...yamlOptions, lineCounter });
  const problems = [
    ...[...document.errors, ...document.warnings]
      .filter((error) => !reportedElsewhere.has(error.code))
      .map((error) => libraryProblem(error, document, lineCounter)),
    ...directives(text, lineCounter),
    ...refusedNodes(document, lineCounter),
  ];
  if (isNonEmpty(problems)) {
    throw new PolicyError(file, problems);
  }
  // A backstop only: every alias has already been refused above, so no test can reach this. It
  // stays so that nothing an alias points to is ever expanded, should that check change.
  return document.toJS({ maxAliasCount: 0 });
}

/** A problem the YAML library found, with its message reworded where a person needs more. */
function libraryProblem(error: YAMLError, document: Document, lineCounter: LineCounter): Problem {
  const [start] = error.pos;
  switch (error.code) {
    case "DUPLICATE_KEY":
      return at(start, lineCounter, `the key ${keyAt(document, start)} is repeated; keep one`);
    case "MULTIPLE_DOCS":
      return at(
        start,
        lineCounter,
        "a policy file holds one YAML document; remove the `---` and what follows",
      );
    default:
      return at(start, lineCounter, error.message);
  }
}

/**
 * A directive (`%YAML`, `%TAG`, or one YAML does not know) changes how the rest of the file is
 * read, so every one is refused, even one that changes nothing. They are found in the parser's
 * tokens, because the document keeps only their effect, and a directive with no effect leaves none.
 */
function directives(text: string, lineCounter: LineCounter): Problem[] {
  return [...new Parser().parse(text)]
    .filter((token) => token.type === "directive")
    .map((token) =>
      at(
        token.offset,
        lineCounter,
        "remove the `%` directive; a policy is always read as YAML 1.2",
      ),
    );
}

/**
 * Finds the nodes the parser accepts but a policy refuses. A tag (`!!str`, `!custom`) changes a
 * value's type. An anchor and its aliases repeat content, and a chain of aliases can expand a
 * small file into billions of values.
 */
function refusedNodes(document: Document, lineCounter: LineCounter): Problem[] {
  const problems: Problem[] = [];
  visit(document, (_key, node) => {
    if (isAlias(node)) {
      problems.push(
        at(
          node.range?.[0] ?? 0,
          lineCounter,
          `remove the alias *${node.source}; write the value out instead`,
        ),
      );
      return;
    }
    if (!isNode(node)) {
      return;
    }
    if (node.anchor !== undefined) {
      problems.push(
        at(
          node.range?.[0] ?? 0,
          lineCounter,
          `remove the anchor &${node.anchor}; a policy has no use for one`,
        ),
      );
    }
    if (node.tag !== undefined) {
      problems.push(
        at(
          node.range?.[0] ?? 0,
          lineCounter,
          `remove the tag ${shortTag(node.tag)}; write the value as plain text`,
        ),
      );
    }
  });
  return problems;
}

/** Writes a standard tag as it is usually typed: `!!str`, not `tag:yaml.org,2002:str`. */
function shortTag(tag: string): string {
  return tag.startsWith(standardTagPrefix) ? `!!${tag.slice(standardTagPrefix.length)}` : tag;
}

/**
 * A problem at a place in the text. For a node with an anchor or a tag, the place is the value
 * just after it.
 */
function at(offset: number, lineCounter: LineCounter, message: string): Problem {
  const { line, col } = lineCounter.linePos(offset);
  return { path: [], message: `line ${line}, column ${col}: ${message}` };
}

/**
 * The mapping key that starts at `offset`, quoted and cut short so a long key stays readable. The
 * library marks only the key's first character, so the key itself is found in the document.
 */
function keyAt(document: Document, offset: number): string {
  let key = "";
  visit(document, {
    Pair(_key, pair) {
      if (isScalar(pair.key) && pair.key.range?.[0] === offset) {
        key = String(pair.key.value);
        return visit.BREAK;
      }
      return undefined;
    },
  });
  return JSON.stringify(key.length > 40 ? `${key.slice(0, 40)}...` : key);
}

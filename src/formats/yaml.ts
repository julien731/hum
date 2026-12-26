import { type Alias, type Document, isMap, isScalar, LineCounter, parseDocument, visit } from "yaml";
import type { z } from "zod";
import type { Diagnostic } from "./diagnostics.js";

/** A YAML document that remembers where it sits in its file, so problems can point at a line. */
export interface LocatedYaml {
  data: unknown;
  /** 1-based line of the problem at `path`, or of the nearest parent that exists. */
  lineOf(path: readonly (string | number)[]): number;
  /** YAML syntax errors, already located. */
  errors: Diagnostic[];
}

/**
 * Parses YAML that starts on line `firstLine` of `file` (for example the line after a
 * frontmatter `---`, or after a code fence).
 */
export function parseLocatedYaml(text: string, file: string, firstLine: number): LocatedYaml {
  const lineCounter = new LineCounter();
  const doc: Document = parseDocument(text, { lineCounter, prettyErrors: false, uniqueKeys: true });
  const toLine = (offset: number) => firstLine + lineCounter.linePos(offset).line - 1;
  const invalid = (offset: number, problem: string) => ({
    file,
    line: toLine(offset),
    message: `Invalid YAML: ${problem}`,
  });
  const errors = doc.errors.map((error) => invalid(error.pos[0], error.message.split("\n")[0] ?? ""));
  // The library leaves these out of `doc.errors`, and `toJS` throws on them.
  if (errors.length === 0) {
    for (const alias of unresolvedAliases(doc)) {
      const problem = `\`*${alias.source}\` refers to a value that isn't defined: put quotes around text that starts with \`*\``;
      errors.push(invalid(alias.range?.[0] ?? 0, problem));
    }
  }
  return {
    data: errors.length > 0 ? undefined : doc.toJS(),
    errors,
    lineOf(path) {
      // Something missing has no place of its own, so fall back to the nearest parent that exists.
      for (let depth = path.length; depth >= 0; depth--) {
        const offset = offsetOf(doc, path.slice(0, depth));
        if (offset !== undefined) return toLine(offset);
      }
      return firstLine;
    },
  };
}

/** Where a key, or what a path without one leads to, starts. Undefined when the document doesn't have it. */
function offsetOf(doc: Document, path: readonly (string | number)[]): number | undefined {
  const at = (path: readonly (string | number)[]): unknown =>
    path.length === 0 ? doc.contents : doc.getIn(path, true);
  const key = path.at(-1);
  const parent = at(path.slice(0, -1));
  let node: unknown;
  if (typeof key === "string" && isMap(parent)) {
    // A key is where its name is, not where its value is.
    node = parent.items.find((pair) => isScalar(pair.key) && pair.key.value === key)?.key;
  } else {
    node = at(path);
  }
  return (node as { range?: [number, number, number] } | null | undefined)?.range?.[0];
}

function unresolvedAliases(doc: Document): Alias[] {
  const aliases: Alias[] = [];
  visit(doc, {
    Alias(_, alias) {
      if (!alias.resolve(doc)) aliases.push(alias);
    },
  });
  return aliases;
}

/** Validates located YAML against a schema, turning each issue into a diagnostic on the right line. */
export function checkSchema<T>(
  located: LocatedYaml,
  schema: z.ZodType<T>,
  file: string,
  describe: string,
): { value: T | undefined; diagnostics: Diagnostic[] } {
  if (located.errors.length > 0) return { value: undefined, diagnostics: located.errors };
  const result = schema.safeParse(located.data ?? {});
  if (result.success) return { value: result.data, diagnostics: [] };
  const diagnostics = result.error.issues.flatMap((issue) => {
    const path = issue.path as (string | number)[];
    // Report each unknown key on its own line, with its full path.
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({
        file,
        line: located.lineOf([...path, key]),
        message: `${describe} has an unknown key \`${[...path, key].join(".")}\``,
      }));
    }
    const where = path.length > 0 ? ` \`${path.join(".")}\`` : "";
    return [{ file, line: located.lineOf(path), message: `${describe}${where}: ${issue.message}` }];
  });
  return { value: undefined, diagnostics };
}

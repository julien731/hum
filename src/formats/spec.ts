import { z } from "zod";
import { DOCUMENT_STATUSES, type Entry, type OpenQuestion, type Spec } from "../model/documents.js";
import type { Diagnostic } from "./diagnostics.js";
import { matchIdEntry, readMarkdown } from "./markdown.js";
import { checkSchema, parseLocatedYaml } from "./yaml.js";

export const SpecFrontmatterSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { error: "use lowercase words joined by hyphens" }),
  key: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{0,9}$/, { error: "use 1 to 10 uppercase letters or digits, starting with a letter" }),
  title: z.string().trim().min(1),
  status: z.enum(DOCUMENT_STATUSES),
});

export interface Parsed<T> {
  value: T | undefined;
  diagnostics: Diagnostic[];
}

/** Reports IDs that appear more than once, on the line of each repeat. */
export function duplicateIds(
  entries: readonly { id: string; line: number }[],
  file: string,
  what: string,
): Diagnostic[] {
  const first = new Map<string, number>();
  const diagnostics: Diagnostic[] = [];
  for (const entry of entries) {
    const seen = first.get(entry.id);
    if (seen === undefined) first.set(entry.id, entry.line);
    else
      diagnostics.push({
        file,
        line: entry.line,
        message: `Duplicate ${what} ${entry.id} (first used on line ${seen})`,
      });
  }
  return diagnostics;
}

export function parseSpec(text: string, file: string): Parsed<Spec> {
  const markdown = readMarkdown(text);
  if (markdown.frontmatter === undefined) {
    return {
      value: undefined,
      diagnostics: [{ file, line: 1, message: "A spec starts with frontmatter between `---` lines" }],
    };
  }
  const located = parseLocatedYaml(markdown.frontmatter, file, markdown.frontmatterLine);
  const { value: front, diagnostics } = checkSchema(located, SpecFrontmatterSchema, file, "Frontmatter");

  const rules: Entry[] = [];
  const criteria: Entry[] = [];
  const questions: OpenQuestion[] = [];
  for (const line of markdown.body) {
    const entry = matchIdEntry(line, "(?:BR|AC|OQ)-\\d+");
    if (!entry) continue;
    if (entry.id.startsWith("BR-")) rules.push(entry);
    else if (entry.id.startsWith("AC-")) criteria.push(entry);
    else questions.push({ ...entry, answered: /^answered\b/i.test(entry.text) });
  }

  diagnostics.push(
    ...duplicateIds(rules, file, "business rule"),
    ...duplicateIds(criteria, file, "acceptance criterion"),
    ...duplicateIds(questions, file, "open question"),
  );
  if (criteria.length === 0) {
    diagnostics.push({
      file,
      line: markdown.body[0]?.number ?? 1,
      message: "A spec needs at least one acceptance criterion (`- **AC-1.** …`)",
    });
  }

  if (!front) return { value: undefined, diagnostics };
  return { value: { file, ...front, rules, criteria, questions }, diagnostics };
}

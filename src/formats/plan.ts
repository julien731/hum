import { z } from "zod";
import {
  DOCUMENT_STATUSES,
  ITEM_TYPES,
  type ItemType,
  type Plan,
  SHARED_FILE_RULES,
  type WorkItem,
} from "../model/documents.js";
import { dependencyCycles, unknownDependencies } from "../model/graph.js";
import type { Diagnostic } from "./diagnostics.js";
import { readMarkdown } from "./markdown.js";
import { type ItemSection, readSections } from "./plan-sections.js";
import { duplicateIds, type Parsed } from "./spec.js";
import { checkSchema, type LocatedYaml, parseLocatedYaml } from "./yaml.js";

export const PlanFrontmatterSchema = z.strictObject({
  status: z.enum(DOCUMENT_STATUSES),
  // Reasons are checked separately, with a clearer message than a schema error.
  shared_files: z
    .array(z.strictObject({ path: z.string().min(1), rule: z.enum(SHARED_FILE_RULES), reason: z.string().optional() }))
    .default([]),
});

type Frontmatter = z.infer<typeof PlanFrontmatterSchema>;

export const ItemBlockSchema = z.strictObject({
  id: z.string().min(1),
  // The type and dependency reasons are checked separately, with clearer messages.
  type: z.string(),
  depends_on: z.array(z.strictObject({ item: z.string().min(1), reason: z.string().optional() })).default([]),
  footprint: z
    .strictObject({ areas: z.array(z.string()).default([]), paths: z.array(z.string()).default([]) })
    .default({ areas: [], paths: [] }),
});

const MALFORMED_HEADING =
  "This looks like a work item, but its heading isn't `## <ID>: <title>` (for example `## SL-1: Build a list`), so it would be skipped";

/** Parses a plan. `feature` is the name of the folder it's in. */
export function parsePlan(text: string, file: string, feature: string): Parsed<Plan> {
  const markdown = readMarkdown(text);
  if (markdown.frontmatter === undefined) {
    return {
      value: undefined,
      diagnostics: [{ file, line: 1, message: "A plan starts with frontmatter between `---` lines" }],
    };
  }
  const located = parseLocatedYaml(markdown.frontmatter, file, markdown.frontmatterLine);
  const { value: front, diagnostics: frontProblems } = checkSchema(located, PlanFrontmatterSchema, file, "Frontmatter");
  const { decisions, sections, malformed } = readSections(markdown.body);
  const parsedItems = sections.map((section) => parseItem(section, file));
  const items = parsedItems.flatMap(({ value }) => value ?? []);

  const diagnostics = [
    ...frontProblems,
    ...sharedFileProblems(front?.shared_files ?? [], located, file),
    ...duplicateIds(decisions, file, "technical decision"),
    ...malformed.map((line) => ({ file, line, message: MALFORMED_HEADING })),
    ...parsedItems.flatMap((item) => item.diagnostics),
    ...duplicateIds(items, file, "work item"),
    ...dependencyProblems(items, file),
  ];
  if (!front) return { value: undefined, diagnostics };
  return {
    value: {
      file,
      spec: feature,
      status: front.status,
      statusLine: located.lineOf(["status"]),
      sharedFiles: front.shared_files.map((rule) => ({
        path: rule.path,
        rule: rule.rule,
        reason: rule.reason?.trim() ?? "",
      })),
      decisions,
      items,
    },
    diagnostics,
  };
}

function sharedFileProblems(rules: Frontmatter["shared_files"], located: LocatedYaml, file: string): Diagnostic[] {
  return rules.flatMap((rule, index) => {
    if (rule.reason?.trim()) return [];
    const line = located.lineOf(["shared_files", index]);
    return [{ file, line, message: `Shared-file rule for "${rule.path}" has no reason` }];
  });
}

/** Parses one item. It has no value when its block is missing or doesn't fit the schema. */
function parseItem(section: ItemSection, file: string): Parsed<WorkItem> {
  const label = section.headingId;
  if (!section.yaml) {
    const message = `${label} has no \`yaml\` block with its id, type, dependencies and footprint`;
    return { value: undefined, diagnostics: [{ file, line: section.line, message }] };
  }
  const block = parseLocatedYaml(section.yaml.text, file, section.yaml.firstLine);
  const { value: data, diagnostics } = checkSchema(block, ItemBlockSchema, file, label);
  if (!data) return { value: undefined, diagnostics };

  const item: WorkItem = {
    id: data.id,
    title: section.title,
    type: data.type as ItemType,
    dependsOn: data.depends_on.map((dep, index) => ({
      item: dep.item,
      reason: dep.reason?.trim() ?? "",
      line: block.lineOf(["depends_on", index]),
    })),
    footprint: data.footprint,
    criteria: section.criteria,
    tests: section.tests,
    line: section.line,
  };
  return { value: item, diagnostics: [...blockProblems(item, label, block, file), ...listProblems(section, file)] };
}

/** What's wrong in an item's YAML block, beyond its schema. `label` is the ID in the item's heading. */
function blockProblems(item: WorkItem, label: string, block: LocatedYaml, file: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const at = (line: number, message: string) => diagnostics.push({ file, line, message });
  if (item.id !== label) {
    at(block.lineOf(["id"]), `The heading says ${label} but the block says id: ${item.id}`);
  }
  if (!ITEM_TYPES.includes(item.type)) {
    at(block.lineOf(["type"]), `${label} has unknown type "${item.type}" (expected ${ITEM_TYPES.join(" or ")})`);
  }
  for (const dep of item.dependsOn) {
    if (!dep.reason) at(dep.line, `${label}'s dependency on ${dep.item} has no reason`);
  }
  if (item.footprint.areas.length === 0 && item.footprint.paths.length === 0) {
    at(block.lineOf(["footprint"]), `${label} has an empty footprint: list at least one area or path`);
  }
  return diagnostics;
}

/** What's wrong in an item's lists of acceptance criteria and tests. */
function listProblems(section: ItemSection, file: string): Diagnostic[] {
  const label = section.headingId;
  const diagnostics: Diagnostic[] = [];
  const at = (line: number, message: string) => diagnostics.push({ file, line, message });
  if (section.criteria.length === 0) at(section.line, `${label} has no acceptance criteria`);
  for (const line of section.unnumbered) {
    at(line, `${label} has an acceptance criterion without an ID (\`- **AC-1.** …\`)`);
  }
  diagnostics.push(...duplicateIds(section.criteria, file, `acceptance criterion in ${label}:`));
  if (section.tests.length === 0) at(section.line, `${label} has no tests: add a **Tests** list`);
  return diagnostics;
}

/** Dependencies on items the plan doesn't have, then dependency cycles. */
function dependencyProblems(items: readonly WorkItem[], file: string): Diagnostic[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const unknown = unknownDependencies(items).map(({ item, dependency }) => ({
    file,
    line: byId.get(item)?.dependsOn.find((dep) => dep.item === dependency)?.line ?? 1,
    message: `${item} depends on unknown item ${dependency}`,
  }));
  const cycles = dependencyCycles(items).map((cycle) => ({
    file,
    line: byId.get(cycle[0] ?? "")?.line ?? 1,
    message: `Dependency cycle: ${cycle.join(" → ")}`,
  }));
  return [...unknown, ...cycles];
}

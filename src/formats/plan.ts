import { z } from "zod";
import {
  DOCUMENT_STATUSES,
  type Entry,
  ITEM_TYPES,
  type ItemType,
  type Plan,
  SHARED_FILE_RULES,
  type WorkItem,
} from "../model/documents.js";
import { dependencyCycles, unknownDependencies } from "../model/graph.js";
import { type Line, matchIdEntry, readMarkdown } from "./markdown.js";
import { duplicateIds, type Parsed } from "./spec.js";
import { checkSchema, parseLocatedYaml } from "./yaml.js";

export const PlanFrontmatterSchema = z.strictObject({
  status: z.enum(DOCUMENT_STATUSES),
  // Reasons are checked separately, with a clearer message than a schema error.
  shared_files: z
    .array(z.strictObject({ path: z.string().min(1), rule: z.enum(SHARED_FILE_RULES), reason: z.string().optional() }))
    .default([]),
});

export const ItemBlockSchema = z.strictObject({
  id: z.string().min(1),
  // The type and dependency reasons are checked separately, with clearer messages.
  type: z.string(),
  depends_on: z.array(z.strictObject({ item: z.string().min(1), reason: z.string().optional() })).default([]),
  footprint: z
    .strictObject({ areas: z.array(z.string()).default([]), paths: z.array(z.string()).default([]) })
    .default({ areas: [], paths: [] }),
});

const ITEM_HEADING = /^## ([A-Z][A-Z0-9]*-\d+): (.+)$/;
/** Any heading that starts with something like an item ID, whatever its level, case or punctuation. */
const ITEM_LIKE_HEADING = /^#{1,6}\s*[A-Za-z][A-Za-z0-9]*-\d+\b/;

interface ItemSection {
  headingId: string;
  title: string;
  line: number;
  yaml?: { text: string; firstLine: number };
  criteria: Entry[];
  tests: string[];
  /** Top-level list items under "Acceptance criteria" that have no ID. */
  unnumbered: number[];
}

/** True for YAML with an item's top-level `id` and at least one other field only items have. */
function looksLikeItemData(lines: readonly string[]): boolean {
  return (
    lines.some((line) => /^id:\s*\S/.test(line)) && lines.some((line) => /^(type|depends_on|footprint):/.test(line))
  );
}

/**
 * Splits a plan's body into item sections. Also returns the lines of headings that look like work
 * items but aren't written as `## <ID>: <title>`: skipping them quietly would drop planned work.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
function readSections(body: Line[]): { decisions: Entry[]; sections: ItemSection[]; malformed: number[] } {
  const decisions: Entry[] = [];
  const sections: ItemSection[] = [];
  const malformed = new Set<number>();
  let section: ItemSection | undefined;
  /** The `##` section being read when it isn't an item section. */
  let other: { line: number } | undefined;
  let mode: "none" | "criteria" | "tests" = "none";
  let yamlLines: string[] | undefined;
  /** A YAML block being read outside an item section, to tell item data from an ordinary example. */
  let otherYaml: string[] | undefined;

  for (const line of body) {
    if (section && yamlLines !== undefined) {
      if (line.fence?.kind === "close") {
        section.yaml = { text: yamlLines.join("\n"), firstLine: line.number - yamlLines.length };
        yamlLines = undefined;
      } else {
        yamlLines.push(line.text);
      }
      continue;
    }
    if (otherYaml !== undefined) {
      if (line.fence?.kind === "close") {
        // Outside an item, a block holding item data means the item's heading is wrong. Other
        // YAML, such as an example in a technical decision, is left alone.
        if (other && looksLikeItemData(otherYaml)) malformed.add(other.line);
        otherYaml = undefined;
      } else {
        otherYaml.push(line.text);
      }
      continue;
    }
    if (line.inFence) {
      // The first YAML code block of an item section holds the item's data.
      const info = line.fence?.kind === "open" ? line.fence.info : undefined;
      const isYaml = info !== undefined && /^ya?ml\b/.test(info);
      if (section && !section.yaml && isYaml) yamlLines = [];
      else if (!section && other && isYaml) otherYaml = [];
      continue;
    }
    if (ITEM_LIKE_HEADING.test(line.text) && !ITEM_HEADING.test(line.text)) {
      // Ends the item before it too, so its content isn't read as part of that item.
      malformed.add(line.number);
      section = undefined;
      other = { line: line.number };
      mode = "none";
      continue;
    }
    if (line.text.startsWith("## ")) {
      const heading = ITEM_HEADING.exec(line.text);
      other = heading ? undefined : { line: line.number };
      section = heading
        ? {
            headingId: heading[1] ?? "",
            title: (heading[2] ?? "").trim(),
            line: line.number,
            criteria: [],
            tests: [],
            unnumbered: [],
          }
        : undefined;
      if (section) sections.push(section);
      mode = "none";
      continue;
    }
    if (!section) {
      const decision = matchIdEntry(line, "TD-\\d+");
      if (decision) decisions.push(decision);
      if (other && /^\*\*Acceptance criteria\*\*\s*$/i.test(line.text)) malformed.add(other.line);
      continue;
    }
    if (/^\*\*Acceptance criteria\*\*\s*$/i.test(line.text)) mode = "criteria";
    else if (/^\*\*Tests\*\*\s*$/i.test(line.text)) mode = "tests";
    else if (/^\*\*[^*]+\*\*\s*$/.test(line.text)) mode = "none";
    else if (mode === "criteria" && line.text.startsWith("- ")) {
      const criterion = matchIdEntry(line, "AC-\\d+");
      if (criterion) section.criteria.push(criterion);
      else section.unnumbered.push(line.number);
    } else if (mode === "tests" && line.text.startsWith("- ")) {
      section.tests.push(line.text.slice(2).trim());
    }
  }
  return { decisions, sections, malformed: [...malformed] };
}

/** Parses a plan. `feature` is the name of the folder it's in. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
export function parsePlan(text: string, file: string, feature: string): Parsed<Plan> {
  const markdown = readMarkdown(text);
  if (markdown.frontmatter === undefined) {
    return {
      value: undefined,
      diagnostics: [{ file, line: 1, message: "A plan starts with frontmatter between `---` lines" }],
    };
  }
  const located = parseLocatedYaml(markdown.frontmatter, file, markdown.frontmatterLine);
  const { value: front, diagnostics } = checkSchema(located, PlanFrontmatterSchema, file, "Frontmatter");
  const at = (line: number, message: string) => diagnostics.push({ file, line, message });

  for (const [index, rule] of (front?.shared_files ?? []).entries()) {
    if (!rule.reason?.trim())
      at(located.lineOf(["shared_files", index]), `Shared-file rule for "${rule.path}" has no reason`);
  }

  const { decisions, sections, malformed } = readSections(markdown.body);
  diagnostics.push(...duplicateIds(decisions, file, "technical decision"));
  for (const line of malformed) {
    at(
      line,
      "This looks like a work item, but its heading isn't `## <ID>: <title>` (for example `## SL-1: Build a list`), so it would be skipped",
    );
  }

  const items: WorkItem[] = [];
  for (const section of sections) {
    const label = section.headingId;
    if (!section.yaml) {
      at(section.line, `${label} has no \`yaml\` block with its id, type, dependencies and footprint`);
      continue;
    }
    const block = parseLocatedYaml(section.yaml.text, file, section.yaml.firstLine);
    const { value: data, diagnostics: blockProblems } = checkSchema(block, ItemBlockSchema, file, label);
    diagnostics.push(...blockProblems);
    if (!data) continue;

    if (data.id !== section.headingId) {
      at(block.lineOf(["id"]), `The heading says ${section.headingId} but the block says id: ${data.id}`);
    }
    if (!(ITEM_TYPES as readonly string[]).includes(data.type)) {
      at(block.lineOf(["type"]), `${label} has unknown type "${data.type}" (expected ${ITEM_TYPES.join(" or ")})`);
    }
    const dependsOn = data.depends_on.map((dep, index) => ({
      item: dep.item,
      reason: dep.reason?.trim() ?? "",
      line: block.lineOf(["depends_on", index]),
    }));
    for (const dep of dependsOn) {
      if (!dep.reason) at(dep.line, `${label}'s dependency on ${dep.item} has no reason`);
    }
    if (data.footprint.areas.length === 0 && data.footprint.paths.length === 0) {
      at(block.lineOf(["footprint"]), `${label} has an empty footprint: list at least one area or path`);
    }
    if (section.criteria.length === 0) at(section.line, `${label} has no acceptance criteria`);
    for (const line of section.unnumbered) {
      at(line, `${label} has an acceptance criterion without an ID (\`- **AC-1.** …\`)`);
    }
    diagnostics.push(...duplicateIds(section.criteria, file, `acceptance criterion in ${label}:`));
    if (section.tests.length === 0) at(section.line, `${label} has no tests: add a **Tests** list`);

    items.push({
      id: data.id,
      title: section.title,
      type: data.type as ItemType,
      dependsOn,
      footprint: data.footprint,
      criteria: section.criteria,
      tests: section.tests,
      line: section.line,
    });
  }

  diagnostics.push(...duplicateIds(items, file, "work item"));
  const lineOfItem = new Map(items.map((item) => [item.id, item]));
  for (const { item, dependency } of unknownDependencies(items)) {
    const dep = lineOfItem.get(item)?.dependsOn.find((d) => d.item === dependency);
    at(dep?.line ?? 1, `${item} depends on unknown item ${dependency}`);
  }
  for (const cycle of dependencyCycles(items)) {
    at(lineOfItem.get(cycle[0] ?? "")?.line ?? 1, `Dependency cycle: ${cycle.join(" → ")}`);
  }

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

import type { Entry } from "../model/documents.js";
import { type Line, matchIdEntry } from "./markdown.js";

const ITEM_HEADING = /^## ([A-Z][A-Z0-9]*-\d+): (.+)$/;
/** Any heading that starts with something like an item ID, whatever its level, case or punctuation. */
const ITEM_LIKE_HEADING = /^#{1,6}\s*[A-Za-z][A-Za-z0-9]*-\d+\b/;
const CRITERIA_LABEL = /^\*\*Acceptance criteria\*\*\s*$/i;
const TESTS_LABEL = /^\*\*Tests\*\*\s*$/i;
const ANY_LABEL = /^\*\*[^*]+\*\*\s*$/;

export interface ItemSection {
  headingId: string;
  title: string;
  line: number;
  yaml: YamlBlock | undefined;
  criteria: Entry[];
  tests: string[];
  /** Top-level list items under "Acceptance criteria" that have no ID. */
  unnumbered: number[];
}

interface YamlBlock {
  text: string;
  firstLine: number;
}

/** A heading and the lines under it, up to the next section. */
interface Section {
  /** Undefined for the lines before the first heading. */
  heading: Line | undefined;
  lines: Line[];
}

/**
 * Splits a plan's body into item sections. Also returns the lines of headings that look like work
 * items but aren't written as `## <ID>: <title>`: skipping them quietly would drop planned work.
 */
export function readSections(body: readonly Line[]): {
  decisions: Entry[];
  sections: ItemSection[];
  malformed: number[];
} {
  const decisions: Entry[] = [];
  const sections: ItemSection[] = [];
  const malformed: number[] = [];
  for (const { heading, lines } of splitAtHeadings(body)) {
    const item = heading && readItemSection(heading, lines);
    if (item) {
      sections.push(item);
      continue;
    }
    decisions.push(...lines.flatMap((line) => matchIdEntry(line, "TD-\\d+") ?? []));
    if (heading && looksLikeItem(heading, lines)) malformed.push(heading.number);
  }
  return { decisions, sections, malformed };
}

function splitAtHeadings(body: readonly Line[]): Section[] {
  let current: Section = { heading: undefined, lines: [] };
  const sections = [current];
  for (const line of body) {
    if (startsSection(line)) {
      current = { heading: line, lines: [] };
      sections.push(current);
    } else {
      current.lines.push(line);
    }
  }
  return sections;
}

/** An item-like heading of any level starts one, so its content isn't read as part of the item before it. */
function startsSection(line: Line): boolean {
  return !line.inFence && (line.text.startsWith("## ") || ITEM_LIKE_HEADING.test(line.text));
}

/** Reads an item's section, or returns undefined when the heading isn't an item's. */
function readItemSection(heading: Line, lines: readonly Line[]): ItemSection | undefined {
  const match = ITEM_HEADING.exec(heading.text);
  if (!match) return undefined;
  return {
    headingId: match[1] ?? "",
    title: (match[2] ?? "").trim(),
    line: heading.number,
    yaml: yamlBlocks(lines)[0],
    ...readLists(lines),
  };
}

/** Reads the lists under an item's "Acceptance criteria" and "Tests" labels. */
function readLists(lines: readonly Line[]): Pick<ItemSection, "criteria" | "tests" | "unnumbered"> {
  const criteria: Entry[] = [];
  const tests: string[] = [];
  const unnumbered: number[] = [];
  let list: "criteria" | "tests" | undefined;
  for (const line of lines) {
    if (line.inFence) continue;
    if (ANY_LABEL.test(line.text)) {
      list = listUnder(line.text);
    } else if (list === "tests" && line.text.startsWith("- ")) {
      tests.push(line.text.slice(2).trim());
    } else if (list === "criteria" && line.text.startsWith("- ")) {
      const criterion = matchIdEntry(line, "AC-\\d+");
      if (criterion) criteria.push(criterion);
      else unnumbered.push(line.number);
    }
  }
  return { criteria, tests, unnumbered };
}

function listUnder(label: string): "criteria" | "tests" | undefined {
  if (CRITERIA_LABEL.test(label)) return "criteria";
  return TESTS_LABEL.test(label) ? "tests" : undefined;
}

/**
 * True when a section that isn't an item's has an item's heading, criteria or data. Other YAML, such
 * as an example in a technical decision, doesn't count.
 */
function looksLikeItem(heading: Line, lines: readonly Line[]): boolean {
  return (
    ITEM_LIKE_HEADING.test(heading.text) ||
    lines.some((line) => !line.inFence && CRITERIA_LABEL.test(line.text)) ||
    yamlBlocks(lines).some((block) => looksLikeItemData(block.text.split("\n")))
  );
}

/** True for YAML with an item's top-level `id` and at least one other field only items have. */
function looksLikeItemData(lines: readonly string[]): boolean {
  return (
    lines.some((line) => /^id:\s*\S/.test(line)) && lines.some((line) => /^(type|depends_on|footprint):/.test(line))
  );
}

/** The YAML code blocks among `lines`, without their fences. A block that is never closed is left out. */
function yamlBlocks(lines: readonly Line[]): YamlBlock[] {
  const blocks: YamlBlock[] = [];
  let open: string[] | undefined;
  for (const line of lines) {
    if (line.fence?.kind === "open") {
      open = /^ya?ml\b/.test(line.fence.info) ? [] : undefined;
    } else if (open && line.fence?.kind === "close") {
      blocks.push({ text: open.join("\n"), firstLine: line.number - open.length });
      open = undefined;
    } else {
      open?.push(line.text);
    }
  }
  return blocks;
}

// Evidence is a pull request's description. Hum writes it, people may edit it, and Hum reads it back.

import { scanFences } from "./markdown.js";

export const RISK_LEVELS = ["low", "medium", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export interface Evidence {
  /** The work item the pull request delivers. */
  item: string;
  intent: string;
  /** The commit the proof is for. Missing from a description written before Hum named it. */
  commit?: string | undefined;
  /** What shows each acceptance criterion is met: tests run and their results, screenshots, logs. */
  proof: string;
  /** The checks Hum ran on the commit and what each answered, one line each. Hum writes them. */
  checks?: string[] | undefined;
  /**
   * Where the work departs from its plan, and why a test or a comment the checks would refuse stands.
   * Missing from a description written before the section existed.
   */
  deviations?: string | undefined;
  risk: {
    level: RiskLevel;
    notes: string;
    /** The changes a reviewer is shown whatever the level, one line each. Hum writes them. */
    alwaysShown?: string[] | undefined;
  };
  /**
   * What the final review and the QA pass said of the commit, criterion by criterion. Hum writes it
   * when it hands the pull request to a person, and a later push takes it out: it no longer speaks
   * for the commit.
   */
  review?: string | undefined;
  /**
   * Which agents and models wrote and reviewed the change, so a reviewer knows what to watch for.
   * Left out when the project turns it off (`evidence.ai_disclosure: false` in hum/config.yaml).
   */
  aiDisclosure?: string | undefined;
  /** Where a reviewer's attention matters most. */
  reviewFocus: string;
  /** The criteria the review and the QA pass didn't say the same of, one line each. Hum writes them. */
  disagreements?: string[] | undefined;
}

/** In the order a description holds them. */
const SECTIONS = {
  intent: "Intent",
  proof: "Proof",
  deviations: "Deviations",
  risk: "Risk",
  review: "Review",
  aiDisclosure: "AI disclosure",
  reviewFocus: "Where to look",
} as const;

type SectionKey = keyof typeof SECTIONS;

const KEYS = Object.keys(SECTIONS) as SectionKey[];
const REQUIRED: readonly SectionKey[] = ["intent", "proof", "risk", "reviewFocus"];

/** The parts of Proof, Risk and Where to look that Hum writes itself. Each one ends its section. */
const CHECKS = "Checks";
const ALWAYS_SHOWN = "Always shown";
const DISAGREEMENTS = "Review and QA disagree";

const MARKER = /<!--\s*hum:evidence\s+item=([A-Z][A-Z0-9]*-\d+)\s*-->/;
const LEVEL = /^\*\*Level:\*\*\s*(\w+)\s*$/;
const COMMIT = /^\*\*Commit:\*\*\s*`?([0-9a-f]{7,64})`?\s*$/;

/** The item a pull-request description says it delivers, by its marker. */
export function evidenceItem(description: string): string | undefined {
  return MARKER.exec(description)?.[1];
}

/** The Deviations section of evidence, however much of the rest is written. Undefined when it has none. */
export function deviationsIn(text: string): string | undefined {
  const found = cut(text).sections.findLast((each) => each.name === SECTIONS.deviations.toLowerCase());
  return found?.lines.slice(1).join("\n").trim();
}

const markerOf = (item: string) => `<!-- hum:evidence item=${item} -->`;

const listed = (title: string, lines: readonly string[] | undefined) =>
  lines === undefined || lines.length === 0 ? "" : `### ${title}\n\n${lines.map((line) => `- ${line}`).join("\n")}`;

const joined = (...parts: string[]) => parts.filter((part) => part !== "").join("\n\n");

/** Each section's text as a description holds it. Undefined for a section the evidence leaves out. */
function bodies(evidence: Evidence): Record<SectionKey, string | undefined> {
  return {
    intent: evidence.intent.trim(),
    proof: joined(
      evidence.commit === undefined ? "" : `**Commit:** ${evidence.commit}`,
      evidence.proof.trim(),
      listed(CHECKS, evidence.checks),
    ),
    deviations: evidence.deviations?.trim(),
    risk: joined(
      `**Level:** ${evidence.risk.level}`,
      evidence.risk.notes.trim(),
      listed(ALWAYS_SHOWN, evidence.risk.alwaysShown),
    ),
    review: evidence.review?.trim(),
    aiDisclosure: evidence.aiDisclosure?.trim(),
    reviewFocus: joined(evidence.reviewFocus.trim(), listed(DISAGREEMENTS, evidence.disagreements)),
  };
}

const section = (key: SectionKey, body: string) => `## ${SECTIONS[key]}\n\n${body}`;

export function renderEvidence(evidence: Evidence): string {
  const text = bodies(evidence);
  return [markerOf(evidence.item), ...KEYS.flatMap((key) => (text[key] === undefined ? [] : [section(key, text[key])]))]
    .join("\n\n")
    .concat("\n");
}

interface Section {
  /** The heading's text, in lower case. */
  name: string;
  /** The heading and everything under it, as written. */
  lines: string[];
}

/** A description cut at its `##` headings. `head` is what comes before the first one. */
function cut(description: string): { head: string[]; sections: Section[] } {
  const head: string[] = [];
  const sections: Section[] = [];
  for (const line of scanFences(description.replace(/\r\n/g, "\n").split("\n"))) {
    const heading = line.inFence ? undefined : /^##\s+(.+?)\s*#*\s*$/.exec(line.text)?.[1];
    if (heading !== undefined) sections.push({ name: heading.toLowerCase(), lines: [line.text] });
    else (sections.at(-1)?.lines ?? head).push(line.text);
  }
  return { head, sections };
}

const keyOf = (name: string) => KEYS.find((key) => SECTIONS[key].toLowerCase() === name);

/**
 * Writes evidence into a description that already holds some: each section Hum knows gets its new
 * text where it stands, and the rest is left as it is, so that what a person added outside those
 * sections survives a push.
 */
export function updateEvidence(description: string, evidence: Evidence): string {
  const { head, sections } = cut(description);
  const text = bodies(evidence);
  const parts: Array<{ key: SectionKey | undefined; text: string }> = [];
  const lastOf = new Map(sections.map((each, index) => [each.name, index]));
  for (const [index, each] of sections.entries()) {
    const key = keyOf(each.name);
    if (key === undefined) parts.push({ key, text: each.lines.join("\n").trimEnd() });
    // When a heading comes twice, the last one is the one read back.
    else if (lastOf.get(each.name) === index && text[key] !== undefined)
      parts.push({ key, text: section(key, text[key]) });
  }
  for (const [order, key] of KEYS.entries()) {
    if (text[key] === undefined || parts.some((part) => part.key === key)) continue;
    const before = KEYS.slice(0, order);
    const after = parts.findLastIndex((part) => part.key !== undefined && before.includes(part.key));
    parts.splice(after + 1, 0, { key, text: section(key, text[key]) });
  }
  const kept = head.join("\n").trim();
  const top = MARKER.test(kept) ? kept.replace(MARKER, markerOf(evidence.item)) : joined(markerOf(evidence.item), kept);
  return [top, ...parts.map((part) => part.text)].join("\n\n").concat("\n");
}

/** Splits a section at the `###` heading of the part Hum writes: the text before it, and the part's list items. */
function splitOwned(text: string, title: string): { text: string; lines: string[] | undefined } {
  const lines = scanFences(text.split("\n"));
  const at = lines.findIndex(
    (line) => !line.inFence && new RegExp(`^###\\s+${title}\\s*#*\\s*$`, "i").test(line.text.trim()),
  );
  if (at === -1) return { text: text.trim(), lines: undefined };
  const items: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const item = line.inFence ? undefined : /^\s{0,3}[-*+]\s+(.*)$/.exec(line.text)?.[1];
    if (item !== undefined) items.push(item.trim());
    else if (line.text.trim() !== "" && items.length > 0) items[items.length - 1] += ` ${line.text.trim()}`;
  }
  return {
    text: lines
      .slice(0, at)
      .map((line) => line.text)
      .join("\n")
      .trim(),
    lines: items,
  };
}

/** The parts a description holds, without the ones it leaves out. */
const written = <T extends object>(parts: T): Partial<T> =>
  Object.fromEntries(Object.entries(parts).filter(([, value]) => value !== undefined)) as Partial<T>;

export type ParsedEvidence = { ok: true; evidence: Evidence } | { ok: false; error: string };

/**
 * Reads evidence back from a pull-request description. Headings match whatever their case, text a
 * person added inside a section is kept, and sections Hum doesn't know are ignored. A description
 * written before the commit and the Deviations section existed is read without them.
 */
export function parseEvidence(description: string): ParsedEvidence {
  const item = evidenceItem(description);
  if (!item)
    return { ok: false, error: "This description has no Hum evidence marker (`<!-- hum:evidence item=… -->`)" };

  const sections = new Map(cut(description).sections.map((each) => [each.name, each.lines.slice(1)]));
  const read = (key: SectionKey): string | undefined => sections.get(SECTIONS[key].toLowerCase())?.join("\n").trim();
  const missing = REQUIRED.filter((key) => read(key) === undefined);
  if (missing.length > 0) {
    return {
      ok: false,
      error: `The description is missing ${missing.map((key) => `"## ${SECTIONS[key]}"`).join(", ")}`,
    };
  }

  const [first = "", ...rest] = (read("risk") ?? "").split("\n");
  const level = LEVEL.exec(first.trim())?.[1]?.toLowerCase();
  if (!level || !(RISK_LEVELS as readonly string[]).includes(level)) {
    return { ok: false, error: `The Risk section must start with "**Level:** low", "medium" or "high"` };
  }
  const risk = splitOwned(rest.join("\n"), ALWAYS_SHOWN);

  const [top = "", ...below] = (read("proof") ?? "").split("\n");
  const commit = COMMIT.exec(top.trim())?.[1];
  const proof = splitOwned(commit === undefined ? (read("proof") ?? "") : below.join("\n"), CHECKS);
  const focus = splitOwned(read("reviewFocus") ?? "", DISAGREEMENTS);

  return {
    ok: true,
    evidence: {
      item,
      intent: read("intent") ?? "",
      proof: proof.text,
      risk: { level: level as RiskLevel, notes: risk.text, ...written({ alwaysShown: risk.lines }) },
      aiDisclosure: read("aiDisclosure"),
      reviewFocus: focus.text,
      ...written({
        commit,
        checks: proof.lines,
        deviations: read("deviations"),
        review: read("review"),
        disagreements: focus.lines,
      }),
    },
  };
}

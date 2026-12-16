// Evidence is a pull request's description. Hum writes it, people may edit it, and Hum reads it back.

import { scanFences } from "./markdown.js";

export const RISK_LEVELS = ["low", "medium", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export interface Evidence {
  /** The work item the pull request delivers. */
  item: string;
  intent: string;
  /** Tests run and their results, screenshots, logs. */
  proof: string;
  risk: { level: RiskLevel; notes: string };
  /**
   * Which agents and models wrote and reviewed the change, so a reviewer knows what to watch for.
   * Left out when the project turns it off (`evidence.ai_disclosure: false` in hum/config.yaml).
   */
  aiDisclosure?: string | undefined;
  /** Where a reviewer's attention matters most. */
  reviewFocus: string;
}

const SECTIONS = {
  intent: "Intent",
  proof: "Proof",
  risk: "Risk",
  aiDisclosure: "AI disclosure",
  reviewFocus: "Where to look",
} as const;

const MARKER = /<!--\s*hum:evidence\s+item=([A-Z][A-Z0-9]*-\d+)\s*-->/;
const LEVEL = /^\*\*Level:\*\*\s*(\w+)\s*$/;

/** The item a pull-request description says it delivers, by its marker. */
export function evidenceItem(description: string): string | undefined {
  return MARKER.exec(description)?.[1];
}

export function renderEvidence(evidence: Evidence): string {
  const risk = [`**Level:** ${evidence.risk.level}`, evidence.risk.notes.trim()].filter(Boolean).join("\n\n");
  return [
    `<!-- hum:evidence item=${evidence.item} -->`,
    `## ${SECTIONS.intent}\n\n${evidence.intent.trim()}`,
    `## ${SECTIONS.proof}\n\n${evidence.proof.trim()}`,
    `## ${SECTIONS.risk}\n\n${risk}`,
    evidence.aiDisclosure === undefined ? undefined : `## ${SECTIONS.aiDisclosure}\n\n${evidence.aiDisclosure.trim()}`,
    `## ${SECTIONS.reviewFocus}\n\n${evidence.reviewFocus.trim()}`,
  ]
    .filter((section) => section !== undefined)
    .join("\n\n")
    .concat("\n");
}

export type ParsedEvidence = { ok: true; evidence: Evidence } | { ok: false; error: string };

/**
 * Reads evidence back from a pull-request description. Headings match whatever their case, text a
 * person added inside a section is kept, and sections Hum doesn't know are ignored.
 */
export function parseEvidence(description: string): ParsedEvidence {
  const text = description.replace(/\r\n/g, "\n");
  const item = evidenceItem(text);
  if (!item)
    return { ok: false, error: "This description has no Hum evidence marker (`<!-- hum:evidence item=… -->`)" };

  const sections = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of scanFences(text.split("\n"))) {
    const heading = line.inFence ? undefined : /^##\s+(.+?)\s*#*\s*$/.exec(line.text)?.[1];
    if (heading !== undefined) {
      current = [];
      sections.set(heading.toLowerCase(), current);
    } else {
      current?.push(line.text);
    }
  }

  const read = (key: keyof typeof SECTIONS): string | undefined =>
    sections.get(SECTIONS[key].toLowerCase())?.join("\n").trim();
  const required = (Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).filter((key) => key !== "aiDisclosure");
  const missing = required.filter((key) => read(key) === undefined);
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

  return {
    ok: true,
    evidence: {
      item,
      intent: read("intent") ?? "",
      proof: read("proof") ?? "",
      risk: { level: level as RiskLevel, notes: rest.join("\n").trim() },
      aiDisclosure: read("aiDisclosure"),
      reviewFocus: read("reviewFocus") ?? "",
    },
  };
}

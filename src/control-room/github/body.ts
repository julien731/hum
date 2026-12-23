// In an issue body, Hum owns one section, between two hidden markers:
//
//   <!-- hum:begin {"record":"item","feature":"shopping-list","item":"SL-2",...} -->
//   ### Acceptance criteria
//   - [ ] **AC-1.** Ticking an item crosses it out and keeps it on the list.
//   <!-- hum:end -->
//
// The opening marker carries what has no visible place, such as the item's type and the fingerprint
// sync left. Everything outside the section belongs to people and is never touched.

import { z } from "zod";
import { scanFences } from "../../formats/markdown.js";
import { FEATURE_NAME, ITEM_TYPES } from "../../model/documents.js";
import { DiscoveredWorkSchema, type RunRecord, RunRecordSchema, spendOf } from "../../model/records.js";
import type { Comment, Criterion, Escalation, Ref } from "../contract.js";

const shared = {
  /** Keeps a set of records apart from the others in the same repository. See `GitHubRoomOptions`. */
  namespace: z.string().min(1).optional(),
};
const feature = z.string().regex(FEATURE_NAME);

const MarkerSchema = z.discriminatedUnion("record", [
  z.object({ record: z.literal("feature"), feature, key: z.string(), synced: z.string(), ...shared }),
  z.object({
    record: z.literal("item"),
    feature,
    item: z.string().min(1),
    type: z.enum(ITEM_TYPES),
    synced: z.string(),
    /** Why the item is blocked: the note of its `hum:blocked` label. */
    blocked: z.string().optional(),
    ...shared,
  }),
  z.object({ record: z.literal("discovered"), work: DiscoveredWorkSchema, ...shared }),
]);

export type Marker = z.infer<typeof MarkerSchema>;
export type ItemMarker = Extract<Marker, { record: "item" }>;

const BEGIN = /^<!-- hum:begin (\{.*\}) -->\s*$/;
const END = /^<!-- hum:end -->\s*$/;

/** JSON that can sit inside an HTML comment: it never holds `-->`, and stays on one line. */
function commentJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

interface Located {
  /** Where the section starts and ends in the body. */
  start: number;
  end: number;
  json: string;
  /** The lines between the two markers. */
  lines: string[];
}

/**
 * Finds Hum's section. Its markers start a line and aren't inside a code block, so an issue that
 * only quotes a section, a bug report about Hum for example, isn't taken for a record.
 */
function locate(body: string): Located | undefined {
  const raw = body.split("\n");
  const lines = scanFences(raw.map((line) => line.replace(/\r$/, "")));
  let offset = 0;
  let begin: { start: number; json: string; index: number } | undefined;
  for (const [index, line] of lines.entries()) {
    const length = raw[index]?.length ?? 0;
    if (!line.inFence) {
      if (!begin) {
        const json = BEGIN.exec(line.text)?.[1];
        if (json !== undefined) begin = { start: offset, json, index };
      } else if (END.test(line.text)) {
        const between = lines.slice(begin.index + 1, index).map((l) => l.text);
        // The section ends with its marker: a \r after it belongs to the text that follows.
        return { start: begin.start, end: offset + line.text.length, json: begin.json, lines: between };
      }
    }
    offset += length + 1;
  }
  return undefined;
}

export interface Section {
  marker: Marker;
  criteria: Criterion[];
  /** The IDs of the criteria that are ticked. */
  ticked: string[];
}

const TASK = /^- \[([ xX])\] \*\*([A-Z][A-Z0-9]*-\d+)\.(?: (.+?):)?\*\*(?: (.*))?$/;

/** Undefined when the issue isn't one of Hum's records. */
export function readSection(body: string): Section | undefined {
  const located = locate(body);
  if (!located) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(located.json);
  } catch {
    return undefined;
  }
  const marker = MarkerSchema.safeParse(json);
  if (!marker.success) return undefined;
  const criteria: Criterion[] = [];
  const ticked: string[] = [];
  for (const line of located.lines) {
    const match = TASK.exec(line);
    if (!match) continue;
    const id = match[2] ?? "";
    criteria.push({ id, title: match[3] ?? "", text: match[4] ?? "" });
    if (match[1] !== " ") ticked.push(id);
  }
  return { marker: marker.data, criteria, ticked };
}

function taskLine(criterion: Criterion, ticked: boolean): string {
  const title = criterion.title ? ` ${criterion.title}:` : "";
  const text = criterion.text ? ` ${criterion.text}` : "";
  return `- [${ticked ? "x" : " "}] **${criterion.id}.${title}**${text}`;
}

const footer = (file: string) =>
  `<sub>Hum keeps this section in step with \`${file}\`. To change it, change that file. Anything written outside this section is left alone.</sub>`;

/** What people see of a record, between the markers. */
function visible(marker: Marker, criteria: readonly Criterion[], ticked: readonly string[]): string[] {
  if (marker.record === "feature") {
    return [
      "Hum tracks this feature here: its work items are the sub-issues of this issue, and run reports arrive as comments.",
      "",
      footer(`hum/specs/${marker.feature}/spec.md`),
    ];
  }
  if (marker.record === "discovered") {
    const { work } = marker;
    const what = { "follow-up": "", problem: "A problem with Hum itself. ", defect: `A defect in ${work.defectIn}. ` };
    const found = work.foundIn === undefined ? "Filed" : `Found while working on ${work.foundIn} and filed`;
    return [
      work.description,
      "",
      `_${what[work.kind]}${found} by \`${work.filedBy}\`. It isn't planned work: it becomes an item only when a plan adds it through a pull request._`,
    ];
  }
  const lines: string[] = [];
  if (marker.blocked !== undefined) {
    lines.push(`> **Blocked:** ${marker.blocked.replace(/\r?\n/g, "\n> ")}`, "");
  }
  if (marker.type === "spike") {
    lines.push("**Spike.** Its result is a written finding, not code to merge.", "");
  }
  if (criteria.length > 0) {
    lines.push("### Acceptance criteria", "");
    for (const criterion of criteria) lines.push(taskLine(criterion, ticked.includes(criterion.id)));
    lines.push("");
  }
  lines.push(footer(`hum/specs/${marker.feature}/plan.md`));
  return lines;
}

export interface SectionInput {
  marker: Marker;
  criteria?: readonly Criterion[];
  ticked?: readonly string[];
}

/**
 * Puts Hum's section into an issue body: in place of the one already there, or as the whole body of
 * a new issue. The text around the section comes back exactly as it was.
 */
export function writeSection(body: string, input: SectionInput): string {
  const { marker, criteria = [], ticked = [] } = input;
  const section = [
    `<!-- hum:begin ${commentJson(marker)} -->`,
    ...visible(marker, criteria, ticked),
    "<!-- hum:end -->",
  ];
  const text = section.join("\n");
  const located = locate(body);
  if (!located) return body.trim() === "" ? text : `${text}\n\n${body}`;
  return body.slice(0, located.start) + text + body.slice(located.end);
}

/** `id` is the feature's key or the item's ID. */
export function issueTitle(id: string, title: string): string {
  return `${id}: ${title}`;
}

/** A title someone rewrote without the ID comes back whole. */
export function recordTitle(id: string, title: string): string {
  const prefix = `${id}: `;
  return title.startsWith(prefix) ? title.slice(prefix.length) : title;
}

const COMMENT = /^<!-- hum:(notice|escalation|run-report)(?: (\{.*\}))? -->\n?([\s\S]*)$/;

export function noticeComment(body: string): string {
  return `<!-- hum:notice -->\n${body}`;
}

export function escalationComment(escalation: Escalation, closed = false): string {
  const marker = { id: escalation.id, ...(closed ? { closed } : {}) };
  return `<!-- hum:escalation ${commentJson(marker)} -->\n${escalation.question}`;
}

const money = (amount: number | undefined) => (amount === undefined ? "" : `$${amount.toFixed(2)}`);
/** Text for one cell of a table: a `|` in it would end the cell, and a `\` before one would undo its escape. */
const cell = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\s*\r?\n\s*/g, " ");

function runSummary(run: RunRecord): string {
  const state = run.endedAt === undefined ? `started ${run.startedAt}` : `ran from ${run.startedAt} to ${run.endedAt}`;
  const rows = run.items.map((item) => {
    const outcome =
      item.outcome === "blocked" ? `blocked: ${item.blockedReason ?? ""}` : (item.outcome ?? "not finished");
    const pullRequest = item.pullRequest === undefined ? "" : `#${item.pullRequest}`;
    const rounds = `${item.localFixRounds} local, ${item.ciFixRounds} CI`;
    const cells = [item.item, cell(outcome), rounds, String(item.reviewCycles), money(spendOf(item)), pullRequest];
    return `| ${cells.join(" | ")} |`;
  });
  const steps = run.items.flatMap((item) =>
    item.steps.map((step) => {
      const who = [step.role, step.tool ?? "no agent tool", step.model ?? "model not reported"].map(cell);
      const cells = [item.item, cell(step.step), ...who, step.startedAt, step.endedAt ?? "", money(step.costUsd)];
      return `| ${cells.join(" | ")} |`;
    }),
  );
  return [
    `**Run \`${run.id}\`** ${state}.`,
    "",
    "| Item | Outcome | Fix rounds | Review cycles | Cost | Pull request |",
    "|---|---|---|---|---|---|",
    ...rows,
    ...(steps.length === 0
      ? []
      : [
          "",
          "| Item | Step | Role | Tool | Model | Started | Ended | Cost |",
          "|---|---|---|---|---|---|---|---|",
          ...steps,
        ]),
  ].join("\n");
}

export function runReportComment(run: RunRecord): string {
  return `<!-- hum:run-report ${commentJson(run)} -->\n${runSummary(run)}`;
}

/**
 * What a comment is. One that starts with a marker is what the marker says, whoever wrote it: the
 * trust filter then keeps or drops it by its author, like any comment. Anything else, including a
 * marker Hum can't read, is a reply.
 */
export function readComment(by: string, text: string, ref: Ref): Comment {
  const body = text.replace(/\r\n/g, "\n");
  const match = COMMENT.exec(body);
  const kind = match?.[1];
  const rest = match?.[3] ?? "";
  if (kind === "notice") return { kind, by, body: rest };
  if (kind === "escalation" || kind === "run-report") {
    try {
      const json: unknown = JSON.parse(match?.[2] ?? "");
      if (kind === "escalation") {
        const { id, closed } = z.object({ id: z.string().min(1), closed: z.boolean().default(false) }).parse(json);
        return { kind, ref, by, id, body: rest, closed };
      }
      return { kind, ref, by, run: RunRecordSchema.parse(json) };
    } catch {
      // Not one of Hum's after all.
    }
  }
  return { kind: "reply", by, body };
}

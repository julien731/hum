// `hum metrics` for a person: one row per item, then one per pairing, under the same columns.

import { list, oneLine } from "../scheduler/words.js";
import { ENOUGH_ITEMS, type Figure, figuresOf, type GroupMetrics } from "./groups.js";
import { type ItemMetrics, pairingLabel } from "./item.js";
import type { Metrics } from "./read.js";

const MISSING = "–";
const NOT_MEASURED = "not measured";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A length of time, to the unit a person would say it in. */
export function span(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  if (hours < 48) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

/** A review on a cheap model costs a fraction of a cent, which two decimals would show as nothing. */
export const money = (amount: number) => `$${amount.toFixed(amount === 0 || amount >= 0.1 ? 2 : 4)}`;

const number = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const rate = (value: number) => value.toFixed(1);

interface Column {
  title: string;
  figure: Figure;
  words(value: number): string;
  /** What an item shows in place of the figure, when it shows something else than the figure or a dash. */
  item?(item: ItemMetrics): string | undefined;
  /** The same for a pairing. */
  group?(group: GroupMetrics): string | undefined;
}

/** A cost with the steps it leaves out, since most build sessions report none. */
function costWords({ steps, reported }: { steps: number; reported: number }, usd: number | undefined) {
  if (steps === 0) return undefined;
  if (usd === undefined) return NOT_MEASURED;
  return `${money(usd)}${reported < steps ? ` for ${reported} of ${count(steps, "step")}` : ""}`;
}

interface Table {
  title: string;
  columns: readonly Column[];
}

const TABLES: readonly Table[] = [
  {
    title: "Time and cost",
    columns: [
      { title: "Building", figure: "buildingMs", words: span },
      { title: "Machine review", figure: "machineReviewMs", words: span },
      {
        title: "Person's review",
        figure: "personReviewMs",
        words: span,
        item: (item) =>
          item.personReviewMs === undefined && item.pullRequest?.state === "ready" ? "not merged yet" : undefined,
      },
      { title: "Blocked", figure: "blockedMs", words: span },
      {
        title: "Cost",
        figure: "costUsd",
        words: money,
        item: (item) => costWords(item.cost, item.cost.usd),
        group: (group) => costWords(group.cost, group.figures.costUsd?.value),
      },
    ],
  },
  {
    title: "Fix rounds and review cycles",
    columns: [
      { title: "Local fix rounds", figure: "localFixRounds", words: number },
      { title: "CI fix rounds", figure: "ciFixRounds", words: number },
      { title: "Review cycles", figure: "reviewCycles", words: number },
    ],
  },
  {
    title: "Findings and comments, per 1,000 changed lines",
    columns: [
      { title: "Changed lines", figure: "changedLines", words: number },
      { title: "Major findings", figure: "majorPer1000", words: rate },
      { title: "Minor findings", figure: "minorPer1000", words: rate },
      {
        title: "Comment lines",
        figure: "commentLinesPer1000",
        words: rate,
        item: (item) => (item.commentLines === undefined && (item.changedLines ?? 0) > 0 ? NOT_MEASURED : undefined),
      },
    ],
  },
  {
    title: "After the hand-over",
    columns: [
      {
        title: "Reverted",
        figure: "reverted",
        words: (value) => (value === 1 ? "yes" : "no"),
        group: ({ figures }) => figures.reverted && `${figures.reverted.value} of ${figures.reverted.items}`,
      },
      {
        title: "Commits after ready",
        figure: "commitsAfterReady",
        words: number,
        // Marked ready, as the changes asked for show, with commits the code host couldn't all give.
        item: (item) =>
          item.commitsAfterReady === undefined && item.changesRequested !== undefined ? NOT_MEASURED : undefined,
      },
      { title: "Changes requested", figure: "changesRequested", words: number },
      { title: "Defects", figure: "defects", words: number },
    ],
  },
];

function itemCell(column: Column, item: ItemMetrics): string {
  const instead = column.item?.(item);
  if (instead !== undefined) return instead;
  const value = figuresOf(item)[column.figure];
  return value === undefined ? MISSING : column.words(value);
}

function groupCell(column: Column, group: GroupMetrics): string {
  const measure = group.figures[column.figure];
  const words = column.group?.(group) ?? (measure === undefined ? MISSING : column.words(measure.value));
  return measure !== undefined && measure.items < ENOUGH_ITEMS ? `${words}*` : words;
}

function aligned(rows: readonly string[][], indent: string): string[] {
  const widths = (rows[0] ?? []).map((_, at) => Math.max(...rows.map((row) => (row[at] ?? "").length)));
  return rows.map((row) => `${indent}${row.map((cell, at) => cell.padEnd(widths[at] ?? 0)).join("  ")}`.trimEnd());
}

function itemTables(items: readonly ItemMetrics[]): string[] {
  return TABLES.flatMap(({ title, columns }) => [
    "",
    title,
    ...aligned(
      [
        ["Item", ...columns.map((column) => column.title)],
        ...items.map((item) => [item.item, ...columns.map((column) => itemCell(column, item))]),
      ],
      "  ",
    ),
  ]);
}

function groupTables(title: string, groups: readonly GroupMetrics[]): string[] {
  if (groups.length === 0) return [];
  return [
    "",
    title,
    ...TABLES.flatMap(({ title: table, columns }) => [
      `  ${table}`,
      ...aligned(
        [
          ["Pairing", "Items", ...columns.map((column) => column.title)],
          ...groups.map((group) => [
            group.pairing,
            String(group.items.length),
            ...columns.map((column) => groupCell(column, group)),
          ]),
        ],
        "    ",
      ),
    ]),
  ];
}

function whoLine(item: ItemMetrics): string {
  if (item.runs.length === 0) return "no run on record";
  const reviewed =
    item.reviewedBy.length === 0
      ? "not reviewed yet"
      : `reviewed by ${pairingLabel(item.reviewedBy)}${item.independentReview === false ? ", not independent" : ""}: ${item.reviewResults.join(", ")}`;
  return `built by ${pairingLabel(item.builtBy)}, ${reviewed}`;
}

function blockLines(items: readonly ItemMetrics[], width: number): string[] {
  return items.flatMap((item) =>
    item.blocks.map((block) => {
      const waited = block.open ? `${span(block.ms)} so far` : span(block.ms);
      return `  ${item.item.padEnd(width)}  ${waited}: ${oneLine(block.reason)}`;
    }),
  );
}

function ignoredLine({ records, labels, comments, pullRequests }: Metrics["ignored"]): string[] {
  const ignored = [
    ...(records > 0 ? [count(records, "record")] : []),
    ...(labels > 0 ? [count(labels, "label")] : []),
    ...(comments > 0 ? [count(comments, "comment")] : []),
    ...(pullRequests > 0 ? [count(pullRequests, "pull request")] : []),
  ];
  return ignored.length === 0 ? [] : ["", `Ignored: ${list(ignored)} from people this project doesn't trust.`];
}

export function renderMetrics(metrics: Metrics): string {
  const { items, features } = metrics;
  const width = Math.max(0, ...items.map((item) => item.item.length));
  const measured = items.filter((item) => item.runs.length > 0).length;
  const of = features.length === 1 ? features[0] : `${features.length} features (${features.join(", ")})`;
  const lines = [`Measurements of ${of}: ${count(items.length, "item")}, ${measured} with a run on record.`];
  if (items.length === 0) return `${lines.join("\n")}\n`;

  const blocks = blockLines(items, width);
  lines.push(
    ...itemTables(items),
    "",
    "Who built and reviewed",
    ...items.map((item) => `  ${item.item.padEnd(width)}  ${whoLine(item)}`),
    "",
    "Blocked, and why",
    ...(blocks.length === 0 ? ["  nothing"] : blocks),
    ...groupTables("By the tool and model that built", metrics.builders),
    ...groupTables("By the tool and model that reviewed", metrics.reviewers),
  );
  if (metrics.builders.length > 0 || metrics.reviewers.length > 0) {
    lines.push(
      "",
      "A pairing's figures are the means of its items', except the three per 1,000 lines, which are taken over",
      "all the lines its items changed, and Reverted, which counts the items.",
    );
  }
  if ([...metrics.builders, ...metrics.reviewers].some(thin)) {
    lines.push("* rests on fewer than three items.");
  }
  lines.push(...ignoredLine(metrics.ignored));
  return `${lines.join("\n")}\n`;
}

const thin = (group: GroupMetrics) => Object.values(group.figures).some((measure) => measure.items < ENOUGH_ITEMS);

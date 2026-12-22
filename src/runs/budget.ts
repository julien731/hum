// What an item's run has used, against what it may use (M2/TD-9). The commands and the hooks both
// answer from here, so they can't disagree.

import type { Limits } from "../formats/config.js";
import { type LimitKind, type RunItem, spendOf } from "../model/records.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The limits a step counts against. Time and spending run out without anything counting them. */
export type CountedLimit = "local-fix-rounds" | "ci-fix-rounds" | "review-cycles";

export interface Usage {
  /** Run time in milliseconds, not counting the time spent blocked. */
  elapsedMs: number;
  localFixRounds: number;
  ciFixRounds: number;
  reviewCycles: number;
  /** Undefined when no tool reported a cost, which isn't zero. */
  spendUsd: number | undefined;
}

export function usageOf(item: RunItem, now: Date): Usage {
  const end = item.endedAt === undefined ? now.getTime() : Date.parse(item.endedAt);
  const start = item.startedAt === undefined ? end : Date.parse(item.startedAt);
  let blocked = 0;
  for (const block of item.blocks) {
    const until = block.to === undefined ? end : Math.min(end, Date.parse(block.to));
    blocked += Math.max(0, until - Date.parse(block.from));
  }
  return {
    elapsedMs: Math.max(0, end - start - blocked),
    localFixRounds: item.localFixRounds,
    ciFixRounds: item.ciFixRounds,
    reviewCycles: item.reviewCycles,
    spendUsd: spendOf(item),
  };
}

/**
 * What the item may use. A limit is granted once more each time a block on it was lifted: the
 * person who answered wants the work to go on, and it couldn't with the limit still used up.
 */
export function allowanceOf(item: RunItem, limits: Limits): Limits {
  const lifted = (kind: LimitKind) =>
    item.blocks.filter((block) => block.limit === kind && block.to !== undefined).length;
  const rounds = (limit: number, kind: LimitKind) => limit + Math.max(limit, 1) * lifted(kind);
  return {
    localFixRounds: rounds(limits.localFixRounds, "local-fix-rounds"),
    ciFixRounds: rounds(limits.ciFixRounds, "ci-fix-rounds"),
    reviewCycles: rounds(limits.reviewCycles, "review-cycles"),
    hours: limits.hours * (1 + lifted("time")),
    spendUsd: limits.spendUsd === undefined ? undefined : limits.spendUsd * (1 + lifted("spending")),
  };
}

/** The limit that has run out by itself, if one has. */
export function exhausted(usage: Usage, allowance: Limits): "time" | "spending" | undefined {
  if (usage.elapsedMs >= allowance.hours * HOUR) return "time";
  if (allowance.spendUsd !== undefined && (usage.spendUsd ?? 0) >= allowance.spendUsd) return "spending";
  return undefined;
}

type Counter = "localFixRounds" | "ciFixRounds" | "reviewCycles";

const COUNTED: Record<CountedLimit, { used: Counter; one: string; many: string }> = {
  "local-fix-rounds": { used: "localFixRounds", one: "local fix round", many: "local fix rounds" },
  "ci-fix-rounds": { used: "ciFixRounds", one: "CI fix round", many: "CI fix rounds" },
  "review-cycles": { used: "reviewCycles", one: "review cycle", many: "review cycles" },
};

/** How many more rounds or cycles the item may count. */
export function leftOf(kind: CountedLimit, usage: Usage, allowance: Limits): number {
  const { used } = COUNTED[kind];
  return Math.max(0, allowance[used] - usage[used]);
}

export function duration(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

const money = (amount: number) => `$${amount.toFixed(2)}`;

/** A limit in words, as in "its limit of 2 local fix rounds". */
export function limitWords(kind: LimitKind, allowance: Limits): string {
  if (kind === "time") return `${duration(allowance.hours * HOUR)} of run time`;
  if (kind === "spending") return `${money(allowance.spendUsd ?? 0)} of spending`;
  const { used, one, many } = COUNTED[kind];
  return `${allowance[used]} ${allowance[used] === 1 ? one : many}`;
}

export function limitsText(limits: Limits): string {
  const spending =
    limits.spendUsd === undefined ? "no limit on spending" : `${money(limits.spendUsd)} of reported spending`;
  return [
    limitWords("local-fix-rounds", limits),
    limitWords("ci-fix-rounds", limits),
    limitWords("review-cycles", limits),
    `${duration(limits.hours * HOUR)} of run time, not counting time spent blocked`,
    `and ${spending}`,
  ].join(", ");
}

/** One line: the time, the rounds and the cycles used and left, and the spending the tools reported. */
export function budgetLine(id: string, usage: Usage, allowance: Limits): string {
  const timeLeft = Math.max(0, allowance.hours * HOUR - usage.elapsedMs);
  const counted = (Object.keys(COUNTED) as CountedLimit[]).map((kind) => {
    const { used, many } = COUNTED[kind];
    return `${many} ${usage[used]} of ${allowance[used]} (${leftOf(kind, usage, allowance)} left)`;
  });
  let spending = "spending not measured";
  if (usage.spendUsd !== undefined && allowance.spendUsd === undefined) {
    spending = `spent ${money(usage.spendUsd)}, with no limit`;
  } else if (usage.spendUsd !== undefined && allowance.spendUsd !== undefined) {
    const left = Math.max(0, allowance.spendUsd - usage.spendUsd);
    spending = `spent ${money(usage.spendUsd)} of ${money(allowance.spendUsd)} (${money(left)} left)`;
  }
  return [
    `Budget for ${id}: time ${duration(usage.elapsedMs)} of ${duration(allowance.hours * HOUR)} (${duration(timeLeft)} left)`,
    ...counted,
    spending,
  ].join(" | ");
}

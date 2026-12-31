// The same figures for each pairing of tool and model (M2/BR-11): the items it built, or reviewed,
// taken together. Each figure says how many items it rests on, since one item proves little.

import { type ItemMetrics, type PairingName, pairingLabel, perThousand } from "./item.js";

/** A figure that rests on fewer items than this says so. */
export const ENOUGH_ITEMS = 3;

export const FIGURES = [
  "buildingMs",
  "machineReviewMs",
  "personReviewMs",
  "blockedMs",
  "costUsd",
  "localFixRounds",
  "ciFixRounds",
  "reviewCycles",
  "changedLines",
  "majorPer1000",
  "minorPer1000",
  "commentLinesPer1000",
  "reverted",
  "commitsAfterReady",
  "changesRequested",
  "defects",
] as const;
export type Figure = (typeof FIGURES)[number];

export interface Measure {
  value: number;
  /** How many items it rests on: the ones that have the figure. */
  items: number;
}

/**
 * A pairing's figures. Each is the mean of its items', but for the three rates per 1,000 lines, which
 * are taken over all the items' lines, and `reverted`, which counts the items that were.
 */
export interface GroupMetrics {
  /** The pairing in words. Items that changed hands are a group of their own. */
  pairing: string;
  by: PairingName[];
  items: string[];
  figures: Partial<Record<Figure, Measure>>;
  /** How many of its items' steps reported the cost that `costUsd` rests on. */
  cost: { steps: number; reported: number };
}

/** An item's figures as numbers. `reverted` is 1 or 0. */
export function figuresOf(item: ItemMetrics): Partial<Record<Figure, number>> {
  const all: Record<Figure, number | undefined> = {
    buildingMs: item.buildingMs,
    machineReviewMs: item.machineReviewMs,
    personReviewMs: item.personReviewMs,
    blockedMs: item.blockedMs,
    costUsd: item.cost.usd,
    localFixRounds: item.localFixRounds,
    ciFixRounds: item.ciFixRounds,
    reviewCycles: item.reviewCycles,
    changedLines: item.changedLines,
    majorPer1000: item.majorPer1000,
    minorPer1000: item.minorPer1000,
    commentLinesPer1000: item.commentLinesPer1000,
    reverted: item.reverted === undefined ? undefined : Number(item.reverted),
    commitsAfterReady: item.commitsAfterReady,
    changesRequested: item.changesRequested,
    defects: item.defects,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** What the items count of something, per 1,000 of the lines they changed between them. */
function rate(items: readonly ItemMetrics[], counted: (item: ItemMetrics) => number | undefined): Measure | undefined {
  const based = items.flatMap((item) => {
    const count = counted(item);
    const lines = item.changedLines ?? 0;
    return count === undefined || lines === 0 ? [] : [{ count, lines }];
  });
  if (based.length === 0) return undefined;
  const value = perThousand(sum(based.map((each) => each.count)), sum(based.map((each) => each.lines)));
  return { value, items: based.length };
}

const RATES: Partial<Record<Figure, (item: ItemMetrics) => number | undefined>> = {
  majorPer1000: (item) => item.findings?.major,
  minorPer1000: (item) => item.findings?.minor,
  commentLinesPer1000: (item) => item.commentLines,
};

function measure(figure: Figure, items: readonly ItemMetrics[]): Measure | undefined {
  const counted = RATES[figure];
  if (counted) return rate(items, counted);
  const values = items.flatMap((item) => {
    const value = figuresOf(item)[figure];
    return value === undefined ? [] : [value];
  });
  if (values.length === 0) return undefined;
  const total = sum(values);
  return { value: figure === "reverted" ? total : total / values.length, items: values.length };
}

/** Groups the items a pairing worked on. An item Hum has no pairing for is in no group. */
export function groupByPairing(
  items: readonly ItemMetrics[],
  pairings: (item: ItemMetrics) => readonly PairingName[],
): GroupMetrics[] {
  const groups = new Map<string, { by: PairingName[]; members: ItemMetrics[] }>();
  for (const item of items) {
    const by = pairings(item);
    if (by.length === 0) continue;
    const label = pairingLabel(by);
    const group = groups.get(label) ?? { by: [...by], members: [] };
    group.members.push(item);
    groups.set(label, group);
  }
  return [...groups].map(([pairing, { by, members }]) => ({
    pairing,
    by,
    items: members.map((item) => item.item),
    cost: {
      steps: sum(members.map((item) => item.cost.steps)),
      reported: sum(members.map((item) => item.cost.reported)),
    },
    figures: Object.fromEntries(
      FIGURES.flatMap((figure) => {
        const measured = measure(figure, members);
        return measured === undefined ? [] : [[figure, measured]];
      }),
    ),
  }));
}

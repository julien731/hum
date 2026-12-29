// What happens to an item during its run, as changes to the run record. Nothing here reads or writes
// anywhere: item.ts decides when, and stores the result.

import {
  type LimitKind,
  type QaPass,
  type ReviewCycle,
  type RunItem,
  RunItemSchema,
  type RunRecord,
  RunRecordSchema,
  type RunStep,
} from "../model/records.js";
import type { AgentTool, Role } from "../model/roles.js";
import type { CountedLimit } from "./budget.js";

export const BUILD_STEP = "build";
export const REVIEW_STEP = "review";
export const QA_STEP = "qa";
/** The kind of model building an item asks for. */
export const BUILD_ROLE: Role = "strong-reasoning";

/** The tool and the model doing a step, as far as Hum could learn them. */
export interface Pairing {
  tool: AgentTool | undefined;
  model: string | undefined;
}

/** To the second: a record a person reads has no use for milliseconds. */
export const stamp = (at: Date) => at.toISOString().replace(/\.\d+Z$/, "Z");

/** A run's ID says what it builds and when it started, so two runs of the same item never share one. */
export function runId(item: string, at: Date): string {
  return `${item}-${stamp(at).replace(/[-:]/g, "")}`;
}

function step(name: string, role: Role, pairing: Pairing, at: Date): RunStep {
  return {
    step: name,
    role,
    ...(pairing.tool === undefined ? {} : { tool: pairing.tool }),
    ...(pairing.model === undefined ? {} : { model: pairing.model }),
    startedAt: stamp(at),
  };
}

/** A run of one item, which starts with its build. */
export function openRun(plan: string, item: string, pairing: Pairing, at: Date): RunRecord {
  return RunRecordSchema.parse({
    id: runId(item, at),
    plan,
    startedAt: stamp(at),
    items: [{ item, startedAt: stamp(at), steps: [step(BUILD_STEP, BUILD_ROLE, pairing, at)] }],
  });
}

export function itemOf(run: RunRecord, id: string): RunItem {
  const item = run.items.find((candidate) => candidate.item === id);
  if (!item) throw new Error(`Run ${run.id} doesn't hold ${id}.`);
  return item;
}

export function withItem(run: RunRecord, item: RunItem): RunRecord {
  return { ...run, items: run.items.map((candidate) => (candidate.item === item.item ? item : candidate)) };
}

/** Whether the item can still move: it isn't built, failed or skipped. A blocked item can. */
export function isUnderWay(run: RunRecord, id: string): boolean {
  const item = run.items.find((candidate) => candidate.item === id);
  return run.endedAt === undefined && item !== undefined && (item.outcome === undefined || item.outcome === "blocked");
}

export function openBlock(item: RunItem): RunItem["blocks"][number] | undefined {
  const last = item.blocks.at(-1);
  return last?.to === undefined ? last : undefined;
}

function endSteps(item: RunItem, at: Date): RunStep[] {
  return item.steps.map((each) => (each.endedAt === undefined ? { ...each, endedAt: stamp(at) } : each));
}

/** Stops the item until a person answers. Its steps end here: the time until then isn't work. */
export function block(item: RunItem, reason: string, limit: LimitKind | undefined, at: Date): RunItem {
  return RunItemSchema.parse({
    ...item,
    outcome: "blocked",
    blockedReason: reason,
    steps: endSteps(item, at),
    blocks: [...item.blocks, { from: stamp(at), reason, ...(limit === undefined ? {} : { limit }) }],
  });
}

export function unblock(item: RunItem, at: Date): RunItem {
  const { outcome: _, blockedReason: __, ...rest } = item;
  return {
    ...rest,
    blocks: item.blocks.map((each) => (each.to === undefined ? { ...each, to: stamp(at) } : each)),
  };
}

/**
 * Makes the build's open step the session's. A session in another tool, or on another model, is
 * another step, so the time and the result of each pairing can be told apart. A person looking from
 * their own terminal takes no step over.
 */
export function resumeBuild(item: RunItem, pairing: Pairing, at: Date): RunItem {
  const open = item.steps.findLast((each) => each.step === BUILD_STEP && each.endedAt === undefined);
  const same = open && (pairing.tool === undefined || (open.tool === pairing.tool && open.model === pairing.model));
  if (same) return item;
  return { ...item, steps: [...endSteps(item, at), step(BUILD_STEP, BUILD_ROLE, pairing, at)] };
}

const COUNTERS = {
  "local-fix-rounds": "localFixRounds",
  "ci-fix-rounds": "ciFixRounds",
  "review-cycles": "reviewCycles",
} as const satisfies Record<CountedLimit, keyof RunItem>;

export function count(item: RunItem, kind: CountedLimit): RunItem {
  return { ...item, [COUNTERS[kind]]: item[COUNTERS[kind]] + 1 };
}

/** The tool that built the item: the one of its last build step that named one. */
export function builderOf(item: RunItem): AgentTool | undefined {
  return item.steps.findLast((each) => each.step === BUILD_STEP && each.tool !== undefined)?.tool;
}

/** What a run with nobody in the session reported of itself. */
export interface Reported {
  durationMs: number;
  tokens?: RunStep["tokens"];
  costUsd?: number;
}

/**
 * Adds the step of a run with nobody in the session, with what its tool reported. It is recorded
 * however it ended: what it spent counts against the item's limits either way.
 */
export function withHeadlessStep(
  item: RunItem,
  name: string,
  agent: { role: Role; tool: AgentTool; model: string },
  from: Date,
  reported: Reported,
): RunItem {
  const done: RunStep = {
    ...step(name, agent.role, agent, from),
    endedAt: stamp(new Date(from.getTime() + reported.durationMs)),
    ...(reported.tokens === undefined ? {} : { tokens: reported.tokens }),
    ...(reported.costUsd === undefined ? {} : { costUsd: reported.costUsd }),
  };
  return { ...item, steps: [...item.steps, done] };
}

/**
 * Records a review cycle. The cycle before it is settled here: each of its major findings was
 * fixed, unless the builder contested it.
 */
export function withReview(item: RunItem, cycle: ReviewCycle): RunItem {
  const before = item.reviews.map((each, index) =>
    index === item.reviews.length - 1
      ? { ...each, findings: { ...each.findings, fixed: Math.max(0, each.findings.major - each.contested.length) } }
      : each,
  );
  return { ...count(item, "review-cycles"), reviews: [...before, cycle] };
}

/** Records the builder's reason for leaving a finding of the last review cycle. A second reason replaces the first. */
export function withContest(item: RunItem, finding: string, reason: string): RunItem {
  const last = item.reviews.length - 1;
  return {
    ...item,
    reviews: item.reviews.map((each, index) =>
      index === last
        ? { ...each, contested: [...each.contested.filter((entry) => entry.finding !== finding), { finding, reason }] }
        : each,
    ),
  };
}

export function withQa(item: RunItem, qa: QaPass): RunItem {
  return { ...item, qaPasses: [...item.qaPasses, qa] };
}

export const WAITED_ON_REVIEW = "It waited on a person's review.";

/**
 * Hands the item to a person: its steps end and its clock stops, and the run stays open for what they
 * ask. An item handed over already keeps the moment its clock stopped, so that the wait isn't counted.
 */
export function handOver(item: RunItem, at: Date): RunItem {
  return { ...item, steps: endSteps(item, at), endedAt: item.endedAt ?? stamp(at) };
}

/** Takes back an item that was handed to a person. The time it waited doesn't count as run time. */
export function takeBack(item: RunItem, at: Date): RunItem {
  const { endedAt, ...rest } = item;
  if (endedAt === undefined) return item;
  return { ...rest, blocks: [...item.blocks, { from: endedAt, to: stamp(at), reason: WAITED_ON_REVIEW }] };
}

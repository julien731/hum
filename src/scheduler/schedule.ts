// "What next" is worked out on request from the approved plans, the pull requests and the control
// room, and never stored (M2/BR-12).

import type { PullRequestState } from "../code-host/contract.js";
import {
  escalationsOf,
  holdOf,
  isFeature,
  isItem,
  LABELS,
  type Ref,
  type RoomRecord,
  runsOf,
} from "../control-room/contract.js";
import type { Footprint, Plan, Spec, WorkItem } from "../model/documents.js";
import { deriveState, type ItemState } from "../model/lifecycle.js";
import { isRunActive, isRunStopped } from "../model/records.js";
import type { TrustedState } from "../trust/trust.js";
import { type Collision, collision, type Overlap } from "./footprint.js";

/** A spec and its plan, both approved. */
export interface Feature {
  feature: string;
  spec: Spec;
  plan: Plan;
}

/** The pull request that says where an item stands, with the files it changes while it is open. */
export interface ItemPullRequest {
  number: number;
  state: PullRequestState;
  files: readonly string[];
}

export interface ScheduleInput {
  features: readonly Feature[];
  state: TrustedState;
  /** By item ID. Only pull requests that passed the trust rules: see src/code-host/items.ts. */
  pullRequests: ReadonlyMap<string, ItemPullRequest>;
}

export interface ScheduledItem {
  feature: string;
  id: string;
  title: string;
  state: ItemState;
  areas: string[];
  /** How many items that aren't accepted yet depend on this one, directly or not. */
  unblocks: number;
  pullRequest?: number;
  /** The item's record in the control room, once the plan is synced. */
  record?: Ref;
}

export type BlockedReason =
  | { kind: "dependency"; items: string[] }
  /** Recorded in the control room, by Hum or by a person, who may give no reason. */
  | { kind: "blocked"; by: string; reason?: string }
  | { kind: "hold"; by: string; on: "item" | "feature" }
  | { kind: "collision"; with: string; state: ItemState; on: Overlap[] };

export interface BlockedItem extends ScheduledItem {
  reasons: BlockedReason[];
}

export interface TogetherItem extends ScheduledItem {
  /** Paths it shares with items listed before it, which an `add-only` rule lets them all change. */
  shares: Array<{ with: string; paths: string[] }>;
}

export type Waiting =
  | { kind: "pull-request"; feature: string; item: string; title: string; number: number; unblocks: number }
  /** `unblocks` counts the item itself, which can't move until the answer comes. */
  | { kind: "question"; feature: string; item: string; title: string; question: string; unblocks: number; record: Ref }
  | { kind: "open-question"; feature: string; id: string; question: string; unblocks: 0 };

export interface Schedule {
  /** Every item of the approved plans, in the order of the plans. */
  items: ScheduledItem[];
  /** Ranked by how much each unblocks, then by the plans' order. */
  ready: ScheduledItem[];
  /** The ready items that can all run at once, filled in rank order. */
  together: TogetherItem[];
  waiting: Waiting[];
  blocked: BlockedItem[];
}

interface Entry {
  feature: Feature;
  item: WorkItem;
  scheduled: ScheduledItem;
  record: RoomRecord | undefined;
  footprint: Footprint;
  /** Work has started and isn't accepted: it holds the files it touches. */
  moving: boolean;
  /** Never set on an item that is moving: a hold only keeps work from starting. */
  hold: BlockedReason | undefined;
}

const byUnblocks = (a: { unblocks: number }, b: { unblocks: number }) => b.unblocks - a.unblocks;

/** How many of a plan's items, not yet accepted, depend on each item, directly or not. */
function dependents(plan: Plan, accepted: ReadonlySet<string>): Map<string, number> {
  const direct = new Map<string, string[]>();
  for (const item of plan.items) {
    for (const dependency of item.dependsOn) {
      direct.set(dependency.item, [...(direct.get(dependency.item) ?? []), item.id]);
    }
  }
  const counts = new Map<string, number>();
  for (const item of plan.items) {
    const seen = new Set<string>();
    const queue = [...(direct.get(item.id) ?? [])];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(direct.get(next) ?? []));
    }
    counts.set(item.id, [...seen].filter((id) => !accepted.has(id)).length);
  }
  return counts;
}

const isOpen = (pull: ItemPullRequest) => pull.state === "draft" || pull.state === "ready";

const blockOf = (record: RoomRecord | undefined) => record?.labels.find((label) => label.name === LABELS.blocked);

function stateOf(
  item: WorkItem,
  facts: {
    record: RoomRecord | undefined;
    pull: ItemPullRequest | undefined;
    runActive: boolean;
    accepted: ReadonlySet<string>;
  },
): ItemState {
  const block = blockOf(facts.record);
  return deriveState({
    planApproved: true,
    dependenciesAccepted: item.dependsOn.every((dependency) => facts.accepted.has(dependency.item)),
    blockedReason: block ? (block.note ?? "blocked") : undefined,
    runActive: facts.runActive,
    pullRequest: facts.pull?.state,
  });
}

/** What an open pull request really changes says more than what the plan predicted. */
function footprintOf(item: WorkItem, pull: ItemPullRequest | undefined): Footprint {
  if (!pull || !isOpen(pull) || pull.files.length === 0) return item.footprint;
  return { areas: item.footprint.areas, paths: [...pull.files] };
}

/** The item's own hold, or else its feature's. */
function holdOn(record: RoomRecord | undefined, featureRecord: RoomRecord | undefined): BlockedReason | undefined {
  const own = record && holdOf(record);
  if (own) return { kind: "hold", by: own.by, on: "item" };
  const inherited = featureRecord && holdOf(featureRecord);
  return inherited && { kind: "hold", by: inherited.by, on: "feature" };
}

function entriesOf(
  feature: Feature,
  { state: room, pullRequests }: ScheduleInput,
  accepted: ReadonlySet<string>,
): Entry[] {
  const records = room.records.filter(
    (record) => record.content.kind !== "discovered" && record.content.feature === feature.feature,
  );
  const featureRecord = records.find(isFeature);
  const itemRecords = records.filter(isItem);
  const runs = runsOf(records).filter((run) => run.plan === feature.feature);
  const unblocks = dependents(feature.plan, accepted);

  return feature.plan.items.map((item) => {
    // The oldest record stands for the item, as it does for sync.
    const record = itemRecords.find((candidate) => candidate.content.item === item.id);
    const pull = pullRequests.get(item.id);
    const runActive = runs.some((run) => isRunActive(run, item.id));
    const state = stateOf(item, { record, pull, runActive, accepted });
    const started = runActive || runs.some((run) => isRunStopped(run, item.id)) || (pull !== undefined && isOpen(pull));
    const moving = state !== "accepted" && started;
    return {
      feature,
      item,
      record,
      scheduled: {
        feature: feature.feature,
        id: item.id,
        title: item.title,
        state,
        areas: item.footprint.areas,
        unblocks: unblocks.get(item.id) ?? 0,
        ...(pull ? { pullRequest: pull.number } : {}),
        ...(record ? { record: record.ref } : {}),
      },
      footprint: footprintOf(item, pull),
      moving,
      hold: moving ? undefined : holdOn(record, featureRecord),
    };
  });
}

function collide(a: Entry, b: Entry): Collision {
  const rules =
    a.feature === b.feature
      ? a.feature.plan.sharedFiles
      : [...a.feature.plan.sharedFiles, ...b.feature.plan.sharedFiles];
  return collision(a.footprint, b.footprint, rules);
}

function recordedBlock(record: RoomRecord | undefined): BlockedReason {
  const block = blockOf(record);
  return { kind: "blocked", by: block?.by ?? "", ...(block?.note === undefined ? {} : { reason: block.note }) };
}

function collisionsWithMoving(entry: Entry, entries: readonly Entry[]): BlockedReason[] {
  return entries
    .filter((other) => other !== entry && other.moving)
    .map((other): BlockedReason & { kind: "collision" } => ({
      kind: "collision",
      with: other.item.id,
      state: other.scheduled.state,
      on: collide(entry, other).on,
    }))
    .filter(({ on }) => on.length > 0);
}

/** Why an item can't start or go on. Empty when nothing stops it, or when it is accepted. */
function reasonsAgainst(entry: Entry, entries: readonly Entry[], accepted: ReadonlySet<string>): BlockedReason[] {
  const { item, scheduled, record } = entry;
  const hold = entry.hold ? [entry.hold] : [];
  switch (scheduled.state) {
    case "approved": {
      const waitsOn = item.dependsOn.map((dependency) => dependency.item).filter((id) => !accepted.has(id));
      return [{ kind: "dependency", items: waitsOn }, ...hold];
    }
    case "blocked":
      return [recordedBlock(record), ...hold];
    case "ready":
      return [...hold, ...collisionsWithMoving(entry, entries)];
    default:
      return [];
  }
}

/** Not the largest group there could be: each item joins unless it collides with one already in. */
function groupInOrder(ready: readonly Entry[]): TogetherItem[] {
  const group: Entry[] = [];
  const together: TogetherItem[] = [];
  for (const entry of ready) {
    const met = group.map((member) => ({ member, ...collide(entry, member) }));
    if (met.some(({ on }) => on.length > 0)) continue;
    group.push(entry);
    together.push({
      ...entry.scheduled,
      shares: met
        .filter(({ shared }) => shared.length > 0)
        .map(({ member, shared }) => ({ with: member.item.id, paths: shared })),
    });
  }
  return together;
}

function pullRequestsToReview(entries: readonly Entry[]): Waiting[] {
  const waiting: Waiting[] = [];
  for (const { scheduled } of entries) {
    if (scheduled.state !== "in-review" || scheduled.pullRequest === undefined) continue;
    const { feature, id, title, unblocks, pullRequest } = scheduled;
    waiting.push({ kind: "pull-request", feature, item: id, title, number: pullRequest, unblocks });
  }
  return waiting;
}

function questionsToAnswer(entries: readonly Entry[]): Waiting[] {
  const waiting: Waiting[] = [];
  for (const { scheduled, record } of entries) {
    if (scheduled.state === "accepted" || !record) continue;
    const { feature, id, title, unblocks } = scheduled;
    for (const { question, answers, closed } of escalationsOf(record)) {
      if (answers.length > 0 || closed) continue;
      waiting.push({
        kind: "question",
        feature,
        item: id,
        title,
        question,
        unblocks: unblocks + 1,
        record: record.ref,
      });
    }
  }
  return waiting;
}

function openQuestions({ feature, spec }: Feature): Waiting[] {
  return spec.questions
    .filter((question) => !question.answered)
    .map(({ id, title, text }) => ({ kind: "open-question", feature, id, question: title || text, unblocks: 0 }));
}

export function schedule(input: ScheduleInput): Schedule {
  const features = [...input.features].sort((a, b) => a.feature.localeCompare(b.feature));
  const accepted = new Set([...input.pullRequests].filter(([, pull]) => pull.state === "merged").map(([id]) => id));
  const entries = features.flatMap((feature) => entriesOf(feature, input, accepted));

  const ready: Entry[] = [];
  const blocked: BlockedItem[] = [];
  for (const entry of entries) {
    const reasons = reasonsAgainst(entry, entries, accepted);
    if (reasons.length > 0) blocked.push({ ...entry.scheduled, reasons });
    else if (entry.scheduled.state === "ready") ready.push(entry);
  }
  ready.sort((a, b) => byUnblocks(a.scheduled, b.scheduled));

  return {
    items: entries.map((entry) => entry.scheduled),
    ready: ready.map((entry) => entry.scheduled),
    together: groupInOrder(ready),
    // The sort is stable: what unblocks as much stays in this order.
    waiting: [...pullRequestsToReview(entries), ...questionsToAnswer(entries), ...features.flatMap(openQuestions)].sort(
      byUnblocks,
    ),
    blocked,
  };
}

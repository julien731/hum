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
import type { Footprint, Plan, SharedFileRule, Spec, WorkItem } from "../model/documents.js";
import { deriveState, type ItemState } from "../model/lifecycle.js";
import { isRunActive } from "../model/records.js";
import type { TrustedState } from "../trust/trust.js";
import { collision, type Overlap } from "./footprint.js";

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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
export function schedule(input: ScheduleInput): Schedule {
  const { pullRequests } = input;
  const features = [...input.features].sort((a, b) => a.feature.localeCompare(b.feature));
  const accepted = new Set([...pullRequests].filter(([, pull]) => pull.state === "merged").map(([id]) => id));
  const labelled = (record: RoomRecord | undefined, name: string) => record?.labels.find((l) => l.name === name);

  const entries: Entry[] = [];
  for (const feature of features) {
    const records = input.state.records.filter(
      (record) => record.content.kind !== "discovered" && record.content.feature === feature.feature,
    );
    const featureRecord = records.find(isFeature);
    const runs = runsOf(records).filter((run) => run.plan === feature.feature);
    const unblocks = dependents(feature.plan, accepted);

    for (const item of feature.plan.items) {
      // The oldest record stands for the item, as it does for sync.
      const record = records.filter(isItem).find((candidate) => candidate.content.item === item.id);
      const pull = pullRequests.get(item.id);
      const open = pull?.state === "draft" || pull?.state === "ready";
      const runActive = runs.some((run) => isRunActive(run, item.id));
      const block = labelled(record, LABELS.blocked);
      const state = deriveState({
        planApproved: true,
        dependenciesAccepted: item.dependsOn.every((dependency) => accepted.has(dependency.item)),
        blockedReason: block ? (block.note ?? "blocked") : undefined,
        runActive,
        pullRequest: pull?.state,
      });
      const ownHold = record && holdOf(record);
      const featureHold = featureRecord && holdOf(featureRecord);
      entries.push({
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
        // What an open pull request really changes says more than what the plan predicted.
        footprint:
          open && pull.files.length > 0 ? { areas: item.footprint.areas, paths: [...pull.files] } : item.footprint,
        moving: state !== "accepted" && (open || runActive),
        hold: ownHold
          ? { kind: "hold", by: ownHold.by, on: "item" }
          : featureHold
            ? { kind: "hold", by: featureHold.by, on: "feature" }
            : undefined,
      });
    }
  }

  const rules = (a: Entry, b: Entry): SharedFileRule[] =>
    a.feature === b.feature
      ? a.feature.plan.sharedFiles
      : [...a.feature.plan.sharedFiles, ...b.feature.plan.sharedFiles];
  const collide = (a: Entry, b: Entry) => collision(a.footprint, b.footprint, rules(a, b));

  const ready: Entry[] = [];
  const blocked: BlockedItem[] = [];
  for (const entry of entries) {
    const { item, scheduled, record } = entry;
    const reasons: BlockedReason[] = [];
    if (scheduled.state === "approved") {
      const waitsOn = item.dependsOn.map((dependency) => dependency.item).filter((id) => !accepted.has(id));
      reasons.push({ kind: "dependency", items: waitsOn });
    } else if (scheduled.state === "blocked") {
      const block = labelled(record, LABELS.blocked);
      reasons.push({
        kind: "blocked",
        by: block?.by ?? "",
        ...(block?.note === undefined ? {} : { reason: block.note }),
      });
    }
    if (scheduled.state === "approved" || scheduled.state === "ready") {
      if (entry.hold) reasons.push(entry.hold);
    }
    if (scheduled.state === "ready") {
      for (const other of entries) {
        if (other === entry || !other.moving) continue;
        const { on } = collide(entry, other);
        if (on.length > 0) reasons.push({ kind: "collision", with: other.item.id, state: other.scheduled.state, on });
      }
      if (reasons.length === 0) ready.push(entry);
    }
    if (reasons.length > 0) blocked.push({ ...scheduled, reasons });
  }
  ready.sort((a, b) => byUnblocks(a.scheduled, b.scheduled));

  // Not the largest group there could be: each item joins unless it collides with one already in.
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

  const waiting: Waiting[] = [];
  for (const { scheduled } of entries) {
    if (scheduled.state !== "in-review" || scheduled.pullRequest === undefined) continue;
    const { feature, id, title, unblocks, pullRequest } = scheduled;
    waiting.push({ kind: "pull-request", feature, item: id, title, number: pullRequest, unblocks });
  }
  for (const { scheduled, record } of entries) {
    if (scheduled.state === "accepted" || !record) continue;
    for (const escalation of escalationsOf(record)) {
      if (escalation.answers.length > 0 || escalation.closed) continue;
      const { feature, id, title, unblocks } = scheduled;
      const { question } = escalation;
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
  for (const { feature, spec } of features) {
    for (const question of spec.questions) {
      if (question.answered) continue;
      waiting.push({
        kind: "open-question",
        feature,
        id: question.id,
        question: question.title || question.text,
        unblocks: 0,
      });
    }
  }
  waiting.sort(byUnblocks);

  return {
    items: entries.map((entry) => entry.scheduled),
    ready: ready.map((entry) => entry.scheduled),
    together,
    waiting,
    blocked,
  };
}

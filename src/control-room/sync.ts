// Sync only sees what the trust filter lets through, so a record opened by an outsider is never taken
// for one of the plan's.

import { createHash } from "node:crypto";
import type { Plan, Spec, WorkItem } from "../model/documents.js";
import { topologicalOrder, unknownDependencies } from "../model/graph.js";
import { readTrusted, requireTrustedActor, type TrustedState } from "../trust/trust.js";
import {
  type ControlRoom,
  type FeatureContent,
  type ItemContent,
  isFeature,
  isItem,
  type PlanContent,
  type Ref,
  type RoomRecord,
} from "./contract.js";

export interface SyncInput {
  spec: Spec;
  /** The plan next to the spec. It must pass `hum validate`. */
  plan: Plan;
  /** People trusted on top of the control room's own writers: `trust.allow` in hum/config.yaml. */
  trustedPeople?: readonly string[];
  /** The items whose pull request is merged. Their records are closed as completed. */
  accepted?: ReadonlySet<string>;
  dryRun?: boolean;
}

/**
 * - `created`: the plan has it and the control room didn't.
 * - `updated`: the plan changed since the last sync.
 * - `restored`: someone changed it in the control room, and sync put back what the plan says.
 * - `closed`: its work was accepted, the plan no longer has it, or it was a second record for the same item.
 */
export type SyncAction = "created" | "updated" | "restored" | "closed";

export interface SyncChange {
  action: SyncAction;
  kind: "feature" | "item";
  /** The feature's name or the item's ID. */
  id: string;
  /** What differed, in words, such as "the dependencies". */
  what: string[];
}

export interface SyncResult {
  /** In the order they were made. Empty when the control room already matched the plan. */
  changes: SyncChange[];
  /** What the trust filter left out of the read. */
  ignored: TrustedState["ignored"];
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
}

function featureDifferences(have: FeatureContent, want: FeatureContent): string[] {
  const found: string[] = [];
  if (have.key !== want.key) found.push("the key");
  if (have.title !== want.title) found.push("the title");
  return found;
}

function itemDifferences(have: ItemContent, want: ItemContent): string[] {
  const found: string[] = [];
  if (have.title !== want.title) found.push("the title");
  if (have.type !== want.type) found.push("the type");
  if (JSON.stringify(have.criteria) !== JSON.stringify(want.criteria)) found.push("the acceptance criteria");
  if (have.parent !== want.parent) found.push("the feature it belongs to");
  if (!sameSet(have.dependsOn, want.dependsOn)) found.push("the dependencies");
  return found;
}

function differences(have: PlanContent, want: PlanContent): string[] {
  if (have.kind === "feature" && want.kind === "feature") return featureDifferences(have, want);
  if (have.kind === "item" && want.kind === "item") return itemDifferences(have, want);
  return [];
}

function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

type Writes = Pick<ControlRoom, "createRecord" | "updateRecord" | "closeRecord" | "reopenRecord" | "comment">;

const dryRunWrites: Writes = {
  createRecord: async () => "(not created yet)",
  updateRecord: async () => {},
  closeRecord: async () => {},
  reopenRecord: async () => {},
  comment: async () => {},
};

/** One sync under way: where it writes, and what it has changed so far. */
interface Pass {
  writes: Writes;
  changes: SyncChange[];
}

const specFile = (feature: string) => `hum/specs/${feature}/spec.md`;
const planFile = (feature: string) => `hum/specs/${feature}/plan.md`;

/** How a change names the record this content stands for. */
const named = (content: PlanContent): Pick<SyncChange, "kind" | "id"> => ({
  kind: content.kind,
  id: content.kind === "feature" ? content.feature : content.item,
});

/** Tells the people who changed a record in the control room what was undone, and where to change it instead. */
function restoreNotice(want: PlanContent, differing: readonly string[], reopened: boolean): string {
  const [decides, source] =
    want.kind === "feature"
      ? ["The spec in git decides a feature's key and title.", specFile(want.feature)]
      : [
          "The plan in git decides an item's title, type, acceptance criteria and dependencies, and whether it's planned at all.",
          planFile(want.feature),
        ];
  return [
    ...(differing.length > 0 ? [`Hum put back what was changed here: ${list(differing)}.`] : []),
    ...(reopened ? [`Hum reopened this record: ${named(want).id} is still planned.`] : []),
    decides,
    `To change any of it, open a pull request on \`${source}\`.`,
  ].join(" ");
}

async function createRecord({ writes, changes }: Pass, want: PlanContent): Promise<Ref> {
  const ref = await writes.createRecord(want);
  changes.push({ action: "created", ...named(want), what: [] });
  return ref;
}

/** Makes an existing record say what the plan says. */
async function bringInLine(
  { writes, changes }: Pass,
  record: RoomRecord<PlanContent>,
  want: PlanContent,
  done: boolean,
): Promise<void> {
  const { ref } = record;
  const differing = differences(record.content, want);
  // Closed as not planned while the plan still has it: reopened. A record closed as completed
  // stays closed, since its work was accepted.
  const reopen = record.closed === "not-planned" && !done;
  // The fingerprint is the plan's content at the last sync. If it still matches, the plan hasn't
  // changed since, so whatever differs was changed in the control room.
  const changedHere = record.content.synced === want.synced;
  const what = [...differing, ...(reopen ? ["closed as not planned"] : [])];
  if (changedHere && what.length === 0) return;

  if (differing.length > 0 || !changedHere) await writes.updateRecord(ref, want);
  if (reopen) await writes.reopenRecord(ref);
  if (changedHere) await writes.comment(ref, restoreNotice(want, differing, reopen));
  changes.push({ action: changedHere ? "restored" : "updated", ...named(want), what });
}

async function closeCopies(
  { writes, changes }: Pass,
  copies: readonly RoomRecord<PlanContent>[],
  want: PlanContent,
): Promise<void> {
  for (const copy of copies) {
    if (copy.closed) continue;
    await writes.closeRecord(copy.ref, "not-planned");
    await writes.comment(copy.ref, `Hum closed this record: another one already stands for ${named(want).id}.`);
    changes.push({ action: "closed", ...named(want), what: ["a second record"] });
  }
}

/** The one record that stands for some content. */
interface Settled {
  ref: Ref;
  content: PlanContent;
  /** Its work was accepted, and the record isn't closed as completed yet. */
  toComplete: boolean;
}

/**
 * Makes the control room hold exactly one record with this content. `candidates` are the records that
 * already stand for it, oldest first. When its work is `done`, closing it is left to `complete`.
 */
async function settle(
  pass: Pass,
  candidates: readonly RoomRecord<PlanContent>[],
  want: PlanContent,
  done: boolean,
): Promise<Settled> {
  const [record, ...copies] = candidates;
  if (record) await bringInLine(pass, record, want, done);
  const ref = record?.ref ?? (await createRecord(pass, want));
  await closeCopies(pass, copies, want);
  return { ref, content: want, toComplete: done && record?.closed !== "completed" };
}

async function complete({ writes, changes }: Pass, { ref, content, toComplete }: Settled): Promise<void> {
  if (!toComplete) return;
  await writes.closeRecord(ref, "completed");
  const why = content.kind === "feature" ? "every item's pull request is merged" : "its pull request is merged";
  changes.push({ action: "closed", ...named(content), what: [why] });
}

/** Closes the records of items the plan no longer has. */
async function closeDropped(
  { writes, changes }: Pass,
  records: readonly RoomRecord<ItemContent>[],
  planned: ReadonlySet<string>,
): Promise<void> {
  for (const { ref, content, closed } of records) {
    if (planned.has(content.item) || closed) continue;
    await writes.closeRecord(ref, "not-planned");
    await writes.comment(
      ref,
      `Hum closed this record: ${content.item} is no longer in the plan. To bring it back, add it to \`${planFile(content.feature)}\` through a pull request.`,
    );
    changes.push({ action: "closed", ...named(content), what: ["removed from the plan"] });
  }
}

function featureContent({ id: feature, key, title }: Spec): FeatureContent {
  return { kind: "feature", feature, key, title, synced: fingerprint([feature, key, title]) };
}

/** `refs` holds the records of the items this one depends on. */
function itemContent(feature: string, item: WorkItem, parent: Ref, refs: ReadonlyMap<string, Ref>): ItemContent {
  const { id, title, type } = item;
  const criteria = item.criteria.map(({ id, title, text }) => ({ id, title, text }));
  const dependencies = item.dependsOn.map((dependency) => dependency.item);
  return {
    kind: "item",
    feature,
    item: id,
    title,
    type,
    criteria,
    parent,
    dependsOn: dependencies.map((dependency) => refs.get(dependency) ?? ""),
    synced: fingerprint([feature, id, title, type, criteria, [...dependencies].sort()]),
  };
}

/** The plan's items, dependencies first. Throws when the plan has no such order. */
function itemsInOrder(spec: Spec, plan: Plan): WorkItem[] {
  if (plan.spec !== spec.id) {
    throw new Error(`The plan belongs to ${plan.spec}, not to the spec of ${spec.id}.`);
  }
  const order = topologicalOrder(plan.items);
  const items = new Map(plan.items.map((item) => [item.id, item]));
  const repeated = items.size !== plan.items.length;
  if (!order || repeated || unknownDependencies(plan.items).length > 0) {
    throw new Error(`The plan of ${spec.id} has errors. Run \`hum validate\` and fix them before syncing.`);
  }
  return order.flatMap((id) => items.get(id) ?? []);
}

export async function syncPlan(room: ControlRoom, input: SyncInput): Promise<SyncResult> {
  const { spec, plan, trustedPeople = [], accepted = new Set<string>(), dryRun = false } = input;
  const feature = spec.id;
  const items = itemsInOrder(spec, plan);

  await requireTrustedActor(room, trustedPeople);
  const state = await readTrusted(room, trustedPeople, { feature });
  const pass: Pass = { writes: dryRun ? dryRunWrites : room, changes: [] };

  const featureRecords = state.records.filter(isFeature).filter((record) => record.content.feature === feature);
  const allAccepted = items.length > 0 && items.every((item) => accepted.has(item.id));
  const parent = await settle(pass, featureRecords, featureContent(spec), allAccepted);

  const itemRecords = state.records.filter(isItem).filter((record) => record.content.feature === feature);
  const refs = new Map<string, Ref>();
  // Dependencies first, so each record can name the records it depends on.
  for (const item of items) {
    const candidates = itemRecords.filter((record) => record.content.item === item.id);
    const content = itemContent(feature, item, parent.ref, refs);
    const settled = await settle(pass, candidates, content, accepted.has(item.id));
    await complete(pass, settled);
    refs.set(item.id, settled.ref);
  }
  await complete(pass, parent);
  await closeDropped(pass, itemRecords, new Set(items.map((item) => item.id)));

  return { changes: pass.changes, ignored: state.ignored };
}

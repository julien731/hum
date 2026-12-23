// Sync only sees what the trust filter lets through, so a record opened by an outsider is never taken
// for one of the plan's.

import { createHash } from "node:crypto";
import type { Plan, Spec } from "../model/documents.js";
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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
function differences(have: PlanContent, want: PlanContent): string[] {
  const found: string[] = [];
  if (have.kind === "feature" && want.kind === "feature") {
    if (have.key !== want.key) found.push("the key");
    if (have.title !== want.title) found.push("the title");
  } else if (have.kind === "item" && want.kind === "item") {
    if (have.title !== want.title) found.push("the title");
    if (have.type !== want.type) found.push("the type");
    if (JSON.stringify(have.criteria) !== JSON.stringify(want.criteria)) found.push("the acceptance criteria");
    if (have.parent !== want.parent) found.push("the feature it belongs to");
    if (!sameSet(have.dependsOn, want.dependsOn)) found.push("the dependencies");
  }
  return found;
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

export async function syncPlan(room: ControlRoom, input: SyncInput): Promise<SyncResult> {
  const { spec, plan, trustedPeople = [], accepted = new Set<string>(), dryRun = false } = input;
  const feature = spec.id;
  if (plan.spec !== feature) {
    throw new Error(`The plan belongs to ${plan.spec}, not to the spec of ${feature}.`);
  }
  // A plan that fails these has no order to create its records in.
  const order = topologicalOrder(plan.items);
  const repeated = new Set(plan.items.map((item) => item.id)).size !== plan.items.length;
  if (!order || repeated || unknownDependencies(plan.items).length > 0) {
    throw new Error(`The plan of ${feature} has errors. Run \`hum validate\` and fix them before syncing.`);
  }

  await requireTrustedActor(room, trustedPeople);
  const state = await readTrusted(room, trustedPeople, { feature });
  const writes = dryRun ? dryRunWrites : room;
  const changes: SyncChange[] = [];
  const specFile = `hum/specs/${feature}/spec.md`;
  const planFile = `hum/specs/${feature}/plan.md`;

  /**
   * Makes the control room hold exactly one record with this content, and returns its ref. The record
   * is left open, or closed as completed when the work is `done`. `candidates` are the records that
   * already stand for it, oldest first.
   */
  const settle = async (
    candidates: readonly RoomRecord<PlanContent>[],
    want: PlanContent,
    done: boolean,
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
  ): Promise<{ ref: Ref; complete: () => Promise<void> }> => {
    const kind = want.kind;
    const id = want.kind === "feature" ? want.feature : want.item;
    const source = want.kind === "feature" ? specFile : planFile;
    const decides =
      want.kind === "feature"
        ? "The spec in git decides a feature's key and title."
        : "The plan in git decides an item's title, type, acceptance criteria and dependencies, and whether it's planned at all.";

    const [record, ...extras] = candidates;
    let ref: Ref;
    if (!record) {
      ref = await writes.createRecord(want);
      changes.push({ action: "created", kind, id, what: [] });
    } else {
      ref = record.ref;
      const differing = differences(record.content, want);
      // Closed as not planned while the plan still has it: reopened. A record closed as completed
      // stays closed, since its work was accepted.
      const reopen = record.closed === "not-planned" && !done;
      // The fingerprint is the plan's content at the last sync. If it still matches, the plan hasn't
      // changed since, so whatever differs was changed in the control room.
      const changedHere = record.content.synced === want.synced;
      const what = [...differing, ...(reopen ? ["closed as not planned"] : [])];
      if (differing.length > 0 || !changedHere) await writes.updateRecord(ref, want);
      if (reopen) await writes.reopenRecord(ref);
      if (changedHere && what.length > 0) {
        const notice = [
          ...(differing.length > 0 ? [`Hum put back what was changed here: ${list(differing)}.`] : []),
          ...(reopen ? [`Hum reopened this record: ${id} is still planned.`] : []),
          decides,
          `To change any of it, open a pull request on \`${source}\`.`,
        ];
        await writes.comment(ref, notice.join(" "));
      }
      if (what.length > 0 || !changedHere) {
        changes.push({ action: changedHere ? "restored" : "updated", kind, id, what });
      }
    }
    for (const extra of extras) {
      if (extra.closed) continue;
      await writes.closeRecord(extra.ref, "not-planned");
      await writes.comment(extra.ref, `Hum closed this record: another one already stands for ${id}.`);
      changes.push({ action: "closed", kind, id, what: ["a second record"] });
    }
    const complete = async () => {
      if (!done || record?.closed === "completed") return;
      await writes.closeRecord(ref, "completed");
      const why = kind === "feature" ? "every item's pull request is merged" : "its pull request is merged";
      changes.push({ action: "closed", kind, id, what: [why] });
    };
    return { ref, complete };
  };

  const featureRecords = state.records.filter(isFeature).filter((record) => record.content.feature === feature);
  const featureContent: FeatureContent = {
    kind: "feature",
    feature,
    key: spec.key,
    title: spec.title,
    synced: fingerprint([feature, spec.key, spec.title]),
  };
  const allAccepted = plan.items.length > 0 && plan.items.every((item) => accepted.has(item.id));
  const settledFeature = await settle(featureRecords, featureContent, allAccepted);
  const featureRef = settledFeature.ref;

  const itemRecords = state.records.filter(isItem).filter((record) => record.content.feature === feature);
  const items = new Map(plan.items.map((item) => [item.id, item]));
  const refs = new Map<string, Ref>();
  // Dependencies first, so each record can name the records it depends on.
  for (const id of order) {
    const item = items.get(id);
    if (!item) continue;
    const criteria = item.criteria.map(({ id, title, text }) => ({ id, title, text }));
    const dependencies = item.dependsOn.map((dependency) => dependency.item);
    const content: ItemContent = {
      kind: "item",
      feature,
      item: id,
      title: item.title,
      type: item.type,
      criteria,
      parent: featureRef,
      dependsOn: dependencies.map((dependency) => refs.get(dependency) ?? ""),
      synced: fingerprint([feature, id, item.title, item.type, criteria, [...dependencies].sort()]),
    };
    const candidates = itemRecords.filter((record) => record.content.item === id);
    const settled = await settle(candidates, content, accepted.has(id));
    await settled.complete();
    refs.set(id, settled.ref);
  }
  await settledFeature.complete();

  for (const record of itemRecords) {
    if (items.has(record.content.item) || record.closed) continue;
    await writes.closeRecord(record.ref, "not-planned");
    await writes.comment(
      record.ref,
      `Hum closed this record: ${record.content.item} is no longer in the plan. To bring it back, add it to \`${planFile}\` through a pull request.`,
    );
    changes.push({ action: "closed", kind: "item", id: record.content.item, what: ["removed from the plan"] });
  }

  return { changes, ignored: state.ignored };
}

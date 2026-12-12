// What every control room must do (spec BR-1 to BR-5). An adapter implements `ControlRoom` for one
// tool, such as GitHub issues, and must pass the contract suite in test/control-room/.
//
// Three rules keep adapters small and safe:
//
// - An adapter reports what the control room holds and who put it there. It never decides whom to
//   trust: src/trust/ does, in one place, before anything else in Hum sees what was read.
// - Every write names its record by a `Ref` that came from a read or an earlier write. An adapter
//   never searches for "the record of item SL-2" to write to it, because anyone can open a record
//   that claims to be SL-2.
// - The plan in git decides structure. An adapter stores and returns it; src/control-room/sync.ts
//   compares it with the plan, once, for every adapter.

import type { ItemType } from "../model/documents.js";
import type { DiscoveredWork, RunRecord } from "../model/records.js";

/**
 * The control room's own ID for a record, such as an issue number. Only the adapter that issued it
 * knows what it means.
 */
export type Ref = string;

/** What a control room supports beyond the contract. Steps check a capability before relying on it. */
export interface Capabilities {
  /** It can call Hum when something changes, so Hum doesn't have to poll. */
  webhooks: boolean;
}

/** Hum's labels (plan TD-11). The prefix keeps them apart from a project's own labels. */
export const LABELS = {
  inProgress: "hum:in-progress",
  inReview: "hum:in-review",
  blocked: "hum:blocked",
  needsYou: "hum:needs-you",
  discovered: "hum:discovered",
} as const;

/**
 * A label on a record, Hum's or the project's own, with who applied it. A person's name identifies
 * them whatever its case, as a GitHub login does.
 */
export interface Label {
  name: string;
  by: string;
  /** Text stored with the label: the reason on `hum:blocked`. */
  note?: string | undefined;
}

/** A comment on a record, with who wrote it. A record's comments are listed oldest first. */
export type Comment = { by: string } & (
  | { kind: "reply"; body: string } // Written by a person, by hand.
  | { kind: "notice"; body: string } // Hum explaining something it did, such as restoring a dependency.
  | { kind: "escalation"; id: string; body: string } // A question from Hum. The replies below it answer it.
  | { kind: "run-report"; run: RunRecord }
);

export interface Criterion {
  id: string;
  title: string;
  text: string;
}

/** A spec, as the control room shows it: the parent of its work items. */
export interface FeatureContent {
  kind: "feature";
  /** The feature's name, which is its folder's (`hum/specs/<feature>/`). */
  feature: string;
  key: string;
  title: string;
  /** See `ItemContent.synced`. */
  synced: string;
}

/** A work item, as the control room shows it. */
export interface ItemContent {
  kind: "item";
  feature: string;
  /** The item's ID in the plan, such as `SL-2`. It links the record to the plan (BR-4). */
  item: string;
  title: string;
  type: ItemType;
  criteria: Criterion[];
  /** The feature's record. Null only when read back: someone detached the item in the control room. */
  parent: Ref | null;
  /** The records of the items this one depends on. Their order doesn't matter. */
  dependsOn: Ref[];
  /**
   * A fingerprint of what the plan said when Hum last wrote this record. The adapter stores it and
   * returns it unchanged, somewhere a person editing the record wouldn't touch. It lets sync tell a
   * change made in the plan from one made in the control room.
   */
  synced: string;
}

/** Work an agent found outside its item (BR-9). */
export interface DiscoveredContent {
  kind: "discovered";
  work: DiscoveredWork;
}

export type RecordContent = FeatureContent | ItemContent | DiscoveredContent;
/** The records a plan is pushed as. */
export type PlanContent = FeatureContent | ItemContent;

/** `completed`: the work was accepted. `not-planned`: the plan no longer has it. */
export type CloseReason = "completed" | "not-planned";

/** One record, as the control room holds it now. */
export interface RoomRecord<C extends RecordContent = RecordContent> {
  ref: Ref;
  /**
   * Who the content comes from: the person who created the record. A control room must only let
   * people with write access edit someone else's record. An adapter for one that doesn't reports
   * the last person who edited the record instead.
   */
  createdBy: string;
  content: C;
  /** Set when the record is closed. */
  closed?: CloseReason | undefined;
  labels: Label[];
  comments: Comment[];
}

/** Everything read from a control room, oldest record first. Not filtered: see src/trust/. */
export interface RoomState {
  records: RoomRecord[];
}

/** Limits a read to one feature: its record and its items' records. */
export interface ReadScope {
  feature: string;
}

export const ROOM_STATUSES = ["in-progress", "in-review", "blocked"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** The label that shows each status. A record carries one of them at most when Hum sets it. */
export const STATUS_LABELS: Record<RoomStatus, string> = {
  "in-progress": LABELS.inProgress,
  "in-review": LABELS.inReview,
  blocked: LABELS.blocked,
};

/**
 * The status Hum shows on an item's record. Only `blocked` is a fact of its own, which is why it
 * needs a reason. The other two display what runs and pull requests already say (BR-2).
 */
export type StoredStatus = { status: "in-progress" | "in-review" } | { status: "blocked"; reason: string };

export interface Escalation {
  /** Unique among the item's escalations. */
  id: string;
  question: string;
}

export interface ControlRoom {
  readonly capabilities: Capabilities;

  /**
   * The account the adapter acts as: everything it writes is reported as created, applied or
   * written by this name.
   */
  whoAmI(): Promise<string>;

  /**
   * True for the owner of the control room's project and for the people who can write to it. With
   * the project's own list, this is the whole of who Hum trusts by default (BR-5). The name comes
   * in lower case, without a leading `@`.
   */
  canWrite(person: string): Promise<boolean>;

  /** Reads the records Hum keeps here, including any that only claim to be Hum's. */
  readState(scope?: ReadScope): Promise<RoomState>;

  // Pushing a plan. Sync calls these; nothing else changes structure.

  /** Creates a record for a feature or an item. */
  createRecord(content: PlanContent): Promise<Ref>;
  /**
   * Replaces a record's content. Whatever else the control room keeps with the record stays: its
   * labels, its comments, and text people wrote around Hum's part (BR-3).
   */
  updateRecord(ref: Ref, content: PlanContent): Promise<void>;
  closeRecord(ref: Ref, reason: CloseReason): Promise<void>;
  reopenRecord(ref: Ref): Promise<void>;
  /** Posts a notice: Hum explaining to people something it did. */
  comment(ref: Ref, body: string): Promise<void>;

  // What Hum stores here because it can't be worked out from anywhere else (BR-2).

  /**
   * Sets the status shown on an item's record, replacing the one before, or clears it. The status
   * is one of `hum:in-progress`, `hum:in-review` and `hum:blocked`, the last with its reason as the
   * label's note. Like any change to a record, it fails for someone who can't write to the control
   * room: an outsider must not be able to remove a status a trusted person set.
   */
  setStatus(item: Ref, status: StoredStatus | undefined): Promise<void>;
  /**
   * Asks the project's people a question about an item: a comment, the `hum:needs-you` label and
   * whatever makes the control room notify them. Their replies on the record are the answers.
   * The label ends up applied by the adapter's account even when someone had put it there before,
   * so a question still shows as needing an answer when an outsider labelled the record first.
   */
  postEscalation(item: Ref, escalation: Escalation): Promise<void>;
  /**
   * Posts a run's record on its feature. A run is posted again as it moves on; the last report of
   * a run is the one that counts.
   */
  postRunReport(feature: Ref, run: RunRecord): Promise<void>;
  /** Files a candidate as a record of its own, labelled `hum:discovered`. */
  fileDiscoveredWork(work: DiscoveredWork): Promise<Ref>;
}

// Reading what a record holds. Give these records that went through the trust filter.

export function isFeature(record: RoomRecord): record is RoomRecord<FeatureContent> {
  return record.content.kind === "feature";
}

export function isItem(record: RoomRecord): record is RoomRecord<ItemContent> {
  return record.content.kind === "item";
}

export function isDiscovered(record: RoomRecord): record is RoomRecord<DiscoveredContent> {
  return record.content.kind === "discovered";
}

/** Strongest first: a block shows over whatever the item was doing when it was blocked. */
const STATUS_ORDER: readonly RoomStatus[] = ["blocked", "in-review", "in-progress"];

/**
 * The status a record's labels show, with who set it. A person can block an item by applying
 * `hum:blocked` by hand, in which case there is no reason.
 */
export function statusOf(
  record: RoomRecord,
): { status: RoomStatus; by: string; reason?: string | undefined } | undefined {
  for (const status of STATUS_ORDER) {
    const label = record.labels.find((l) => l.name === STATUS_LABELS[status]);
    if (label) return { status, by: label.by, ...(label.note === undefined ? {} : { reason: label.note }) };
  }
  return undefined;
}

export interface AskedEscalation extends Escalation {
  /** Who asked: the account Hum was running as. */
  by: string;
  answers: Array<{ by: string; body: string }>;
}

/**
 * A record's escalations with their answers. A reply answers the latest question above it; replies
 * above the first question answer nothing.
 */
export function escalationsOf(record: RoomRecord): AskedEscalation[] {
  const escalations: AskedEscalation[] = [];
  for (const comment of record.comments) {
    if (comment.kind === "escalation") {
      escalations.push({ id: comment.id, question: comment.body, by: comment.by, answers: [] });
    } else if (comment.kind === "reply") {
      escalations.at(-1)?.answers.push({ by: comment.by, body: comment.body });
    }
  }
  return escalations;
}

/** Every run reported on the given records, each as its last report says, in the order they first appear. */
export function runsOf(records: readonly RoomRecord[]): RunRecord[] {
  const runs = new Map<string, RunRecord>();
  for (const record of records) {
    for (const comment of record.comments) {
      if (comment.kind === "run-report") runs.set(comment.run.id, comment.run);
    }
  }
  return [...runs.values()];
}

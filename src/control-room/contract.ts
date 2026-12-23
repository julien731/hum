// Every write names its record by a `Ref` that came from a read or an earlier write. An adapter never
// searches for "the record of item SL-2" to write to it, because anyone can open a record that claims
// to be SL-2.

import type { ItemType } from "../model/documents.js";
import type { DiscoveredWork, RunRecord } from "../model/records.js";

/**
 * The control room's own ID for a record, such as an issue number. Only the adapter that issued it
 * knows what it means.
 */
export type Ref = string;

/** What a control room supports beyond the contract. */
export interface Capabilities {
  /** It can call Hum when something changes, so Hum doesn't have to poll. */
  webhooks: boolean;
}

/** The prefix keeps them apart from a project's own labels. */
export const LABELS = {
  inProgress: "hum:in-progress",
  inReview: "hum:in-review",
  blocked: "hum:blocked",
  needsYou: "hum:needs-you",
  discovered: "hum:discovered",
  /** Applied by a person, on an item or on a feature, to keep work from starting. */
  hold: "hum:hold",
  /** On a report of a problem with Hum itself, next to `hum:discovered`. */
  problem: "hum:problem",
  /** On a report of a defect in an accepted item, next to `hum:discovered`. */
  defect: "hum:defect",
} as const;

/** Hum's or the project's own. `by` identifies a person whatever its case, as a GitHub login does. */
export interface Label {
  name: string;
  by: string;
  /** Text stored with the label: the reason on `hum:blocked`. */
  note?: string | undefined;
}

/**
 * A record's comments are listed oldest first. The ones Hum changes later carry a `ref`, since anyone
 * can write a comment that claims to be the same question or the same run's report.
 */
export type Comment = { by: string } & (
  | { kind: "reply"; body: string } // Written by a person, by hand.
  | { kind: "notice"; body: string } // Hum explaining something it did, such as restoring a dependency.
  // A question from Hum. The replies below it answer it. Closed, it no longer waits on anyone.
  | { kind: "escalation"; ref: Ref; id: string; body: string; closed: boolean }
  | { kind: "run-report"; ref: Ref; run: RunRecord }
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

export interface ItemContent {
  kind: "item";
  feature: string;
  /** The item's ID in the plan, such as `SL-2`. It links the record to the plan. */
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

/** Work an agent found outside its item. */
export interface DiscoveredContent {
  kind: "discovered";
  work: DiscoveredWork;
}

export type RecordContent = FeatureContent | ItemContent | DiscoveredContent;
/** The records a plan is pushed as. */
export type PlanContent = FeatureContent | ItemContent;

/** `completed`: the work was accepted. `not-planned`: the plan no longer has it. */
export type CloseReason = "completed" | "not-planned";

export interface RoomRecord<C extends RecordContent = RecordContent> {
  ref: Ref;
  /**
   * Who the content comes from: the person who created the record. A control room must only let
   * people with write access edit someone else's record. An adapter for one that doesn't reports
   * the last person who edited the record instead.
   */
  createdBy: string;
  content: C;
  closed?: CloseReason | undefined;
  labels: Label[];
  comments: Comment[];
  /**
   * The IDs of an item's acceptance criteria that are marked as verified. Not part of the content:
   * the plan doesn't decide it, so replacing the content keeps it.
   */
  verified: string[];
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

/** A record carries at most one of these when Hum sets it. */
export const STATUS_LABELS: Record<RoomStatus, string> = {
  "in-progress": LABELS.inProgress,
  "in-review": LABELS.inReview,
  blocked: LABELS.blocked,
};

/**
 * Only `blocked` is a fact of its own, which is why it needs a reason. The other two display what runs
 * and pull requests already say.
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
   * True for the owner of the control room's project and for the people who can write to it. The
   * name comes in lower case, without a leading `@`.
   */
  canWrite(person: string): Promise<boolean>;

  /** Reads the records Hum keeps here, including any that only claim to be Hum's. */
  readState(scope?: ReadScope): Promise<RoomState>;

  // Pushing a plan. Sync calls these; nothing else changes structure.

  createRecord(content: PlanContent): Promise<Ref>;
  /**
   * Replaces a record's content. Whatever else the control room keeps with the record stays: its
   * labels, its comments, and text people wrote around Hum's part.
   */
  updateRecord(ref: Ref, content: PlanContent): Promise<void>;
  closeRecord(ref: Ref, reason: CloseReason): Promise<void>;
  reopenRecord(ref: Ref): Promise<void>;
  /** Posts a notice: Hum explaining to people something it did. */
  comment(ref: Ref, body: string): Promise<void>;

  // What Hum stores here because it can't be worked out from anywhere else.

  /**
   * Sets the status shown on an item's record, replacing the one before, or clears it. The reason of
   * a block is its label's note. Like any change to a record, it fails for someone who can't write to
   * the control room: an outsider must not be able to remove a status a trusted person set.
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
   * Closes a question: it no longer waits on anyone, and `hum:needs-you` goes from the item. Hum
   * keeps one question open per item, so no other one still needs the label. Like a status, it
   * fails for someone who can't write to the control room.
   */
  closeEscalation(item: Ref, escalation: Ref): Promise<void>;
  /**
   * Posts a run's record on its feature, or puts it in place of the report `replaces` names, which
   * must be an earlier report of the same run on that feature. A run keeps one report as it moves
   * on, so a feature's record doesn't fill up.
   */
  postRunReport(feature: Ref, run: RunRecord, replaces?: Ref): Promise<void>;
  /** Marks acceptance criteria of an item as verified, on top of the ones that already are. */
  markVerified(item: Ref, criteria: readonly string[]): Promise<void>;
  /**
   * Files a report as a record of its own, labelled `hum:discovered`, and `hum:problem` or
   * `hum:defect` when that is its kind.
   */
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

/** Who holds a record back with `hum:hold`: an item, or every item of a feature. */
export function holdOf(record: RoomRecord): { by: string } | undefined {
  const label = record.labels.find((l) => l.name === LABELS.hold);
  return label && { by: label.by };
}

export interface AskedEscalation extends Escalation {
  ref: Ref;
  /** Who asked: the account Hum was running as. */
  by: string;
  answers: Array<{ by: string; body: string }>;
  closed: boolean;
}

/**
 * A record's escalations with their answers. A reply answers the latest question above it; replies
 * above the first question answer nothing.
 */
export function escalationsOf(record: RoomRecord): AskedEscalation[] {
  const escalations: AskedEscalation[] = [];
  for (const comment of record.comments) {
    if (comment.kind === "escalation") {
      const { ref, id, body, by, closed } = comment;
      escalations.push({ ref, id, question: body, by, answers: [], closed });
    } else if (comment.kind === "reply") {
      escalations.at(-1)?.answers.push({ by: comment.by, body: comment.body });
    }
  }
  return escalations;
}

export interface RunReport {
  /** The report itself, to replace it as the run moves on. */
  ref: Ref;
  /** The feature's record it is on. */
  feature: Ref;
  run: RunRecord;
}

/** Every run reported on the given records, each as its last report says, in the order they first appear. */
export function runReportsOf(records: readonly RoomRecord[]): RunReport[] {
  const reports = new Map<string, RunReport>();
  for (const record of records) {
    for (const comment of record.comments) {
      if (comment.kind === "run-report") {
        reports.set(comment.run.id, { ref: comment.ref, feature: record.ref, run: comment.run });
      }
    }
  }
  return [...reports.values()];
}

export function runsOf(records: readonly RoomRecord[]): RunRecord[] {
  return runReportsOf(records).map((report) => report.run);
}

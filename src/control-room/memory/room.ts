// `MemoryRoom` is the tool itself, the way GitHub is. `as(person)` gives the adapter acting as one
// account, the way a token does. Like a public repository, it lets anyone open a record, comment
// and label, and only lets people with write access change someone else's record or its status.

import { DiscoveredWorkSchema, RunRecordSchema } from "../../model/records.js";
import {
  type CloseReason,
  type Comment,
  type ControlRoom,
  LABELS,
  type Label,
  type RecordContent,
  type Ref,
  type RoomRecord,
  STATUS_LABELS,
} from "../contract.js";

export interface MemoryRoomOptions {
  owner: string;
  /** People with write access, besides the owner. */
  collaborators?: readonly string[];
}

const statusLabels: readonly string[] = Object.values(STATUS_LABELS);

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class MemoryRoom {
  /** How many changes were made here, by Hum or by hand. Tests use it to prove a sync made none. */
  writes = 0;
  private readonly records: RoomRecord[] = [];
  private readonly writers: string[];
  private comments = 0;

  constructor(options: MemoryRoomOptions) {
    this.writers = [options.owner, ...(options.collaborators ?? [])];
  }

  canWrite(person: string): boolean {
    return this.writers.some((writer) => sameName(writer, person));
  }

  grant(person: string): void {
    if (!this.canWrite(person)) this.writers.push(person);
  }

  // What people do by hand in a control room, outside Hum.

  reply(person: string, ref: Ref, body: string): void {
    this.addComment(ref, { kind: "reply", by: person, body });
  }

  label(person: string, ref: Ref, name: string): void {
    this.applyLabel(this.find(ref), { name, by: person });
    this.writes++;
  }

  as(person: string): ControlRoom {
    return {
      capabilities: { webhooks: false },
      whoAmI: async () => person,
      canWrite: async (other) => this.canWrite(other),
      readState: async (scope) => ({
        records: structuredClone(
          this.records.filter(
            (record) => !scope || (record.content.kind !== "discovered" && record.content.feature === scope.feature),
          ),
        ),
      }),
      createRecord: async (content) => {
        if (content.kind === "item") this.checkLinks(content.parent, content.dependsOn);
        return this.add(person, content);
      },
      updateRecord: async (ref, content) => {
        const record = this.own(person, ref);
        if (record.content.kind !== content.kind) {
          throw new Error(`Record ${ref} is a ${record.content.kind}, not a ${content.kind}.`);
        }
        if (content.kind === "item") {
          this.checkLinks(content.parent, content.dependsOn);
          // A criterion the plan dropped has nothing left to verify.
          record.verified = record.verified.filter((id) => content.criteria.some((c) => c.id === id));
        }
        record.content = structuredClone(content);
        this.writes++;
      },
      closeRecord: async (ref, reason) => {
        this.setClosed(person, ref, reason);
      },
      reopenRecord: async (ref) => {
        this.setClosed(person, ref, undefined);
      },
      comment: async (ref, body) => {
        this.addComment(ref, { kind: "notice", by: person, body });
      },
      setStatus: async (ref, status) => {
        // Setting a status removes the one before, so it takes the same access as changing the record.
        const record = this.own(person, ref, "item");
        record.labels = record.labels.filter((label) => !statusLabels.includes(label.name));
        if (status) {
          record.labels.push({
            name: STATUS_LABELS[status.status],
            by: person,
            ...(status.status === "blocked" ? { note: status.reason } : {}),
          });
        }
        this.writes++;
      },
      postEscalation: async (ref, escalation) => {
        const record = this.find(ref, "item");
        record.comments.push({
          kind: "escalation",
          ref: this.commentRef(),
          by: person,
          id: escalation.id,
          body: escalation.question,
          closed: false,
        });
        this.applyLabel(record, { name: LABELS.needsYou, by: person });
        this.writes++;
      },
      closeEscalation: async (ref, escalation) => {
        // Closing takes the label off, so it takes the same access as changing the record.
        const record = this.own(person, ref, "item");
        const comment = record.comments.find((c) => c.kind === "escalation" && c.ref === escalation);
        if (comment?.kind !== "escalation") throw new Error(`There is no question ${escalation} on record ${ref}.`);
        comment.closed = true;
        record.labels = record.labels.filter((label) => label.name !== LABELS.needsYou);
        this.writes++;
      },
      postRunReport: async (ref, run, replaces) => {
        const record = this.find(ref, "feature");
        const report = RunRecordSchema.parse(run);
        if (replaces === undefined) {
          this.addComment(ref, { kind: "run-report", ref: this.commentRef(), by: person, run: report });
          return;
        }
        const comment = record.comments.find((c) => c.kind === "run-report" && c.ref === replaces);
        if (comment?.kind !== "run-report" || comment.run.id !== report.id) {
          throw new Error(`There is no report of run ${report.id} to replace on record ${ref}.`);
        }
        if (!sameName(comment.by, person) && !this.canWrite(person)) {
          throw new Error(`${person} can't change a report ${comment.by} wrote.`);
        }
        comment.run = report;
        this.writes++;
      },
      markVerified: async (ref, criteria) => {
        const record = this.own(person, ref, "item");
        const known = record.content.kind === "item" ? record.content.criteria.map((c) => c.id) : [];
        const unknown = criteria.filter((id) => !known.includes(id));
        if (unknown.length > 0) throw new Error(`Record ${ref} has no criterion ${unknown.join(", ")}.`);
        record.verified = known.filter((id) => record.verified.includes(id) || criteria.includes(id));
        this.writes++;
      },
      fileDiscoveredWork: async (work) => {
        const filed = DiscoveredWorkSchema.parse(work);
        const ref = this.add(person, { kind: "discovered", work: filed });
        const record = this.find(ref);
        record.labels.push({ name: LABELS.discovered, by: person });
        if (filed.kind === "problem") record.labels.push({ name: LABELS.problem, by: person });
        if (filed.kind === "defect") record.labels.push({ name: LABELS.defect, by: person });
        return ref;
      },
    };
  }

  private find(ref: Ref, kind?: RecordContent["kind"]): RoomRecord {
    const record = this.records.find((r) => r.ref === ref);
    if (!record) throw new Error(`There is no record ${ref} in the control room.`);
    if (kind && record.content.kind !== kind) {
      throw new Error(`Record ${ref} is a ${record.content.kind}, not a ${kind}.`);
    }
    return record;
  }

  /** People may change their own records, and anyone's if they have write access. */
  private mayChange(person: string, record: RoomRecord): boolean {
    return sameName(record.createdBy, person) || this.canWrite(person);
  }

  /** A record the person may change. */
  private own(person: string, ref: Ref, kind?: RecordContent["kind"]): RoomRecord {
    const record = this.find(ref, kind);
    if (!this.mayChange(person, record)) {
      throw new Error(`${person} can't change record ${ref}: it belongs to ${record.createdBy}.`);
    }
    return record;
  }

  /**
   * Puts a label on a record. When the label is already there, it becomes the newcomer's only if
   * they may change the record. So a label from someone trusted is never hidden behind the same
   * label applied earlier by an outsider, and an outsider can't take a trusted label over.
   */
  private applyLabel(record: RoomRecord, label: Label): void {
    const at = record.labels.findIndex((existing) => existing.name === label.name);
    if (at === -1) record.labels.push(label);
    else if (this.mayChange(label.by, record)) record.labels[at] = label;
  }

  private checkLinks(parent: Ref | null, dependsOn: readonly Ref[]): void {
    if (parent !== null) this.find(parent, "feature");
    for (const ref of dependsOn) this.find(ref, "item");
  }

  private add(person: string, content: RecordContent): Ref {
    const ref = String(this.records.length + 1);
    this.records.push({
      ref,
      createdBy: person,
      content: structuredClone(content),
      labels: [],
      comments: [],
      verified: [],
    });
    this.writes++;
    return ref;
  }

  private commentRef(): Ref {
    return `c${++this.comments}`;
  }

  private addComment(ref: Ref, comment: Comment): void {
    this.find(ref).comments.push(structuredClone(comment));
    this.writes++;
  }

  private setClosed(person: string, ref: Ref, reason: CloseReason | undefined): void {
    const record = this.own(person, ref);
    if (reason) record.closed = reason;
    else delete record.closed;
    this.writes++;
  }
}

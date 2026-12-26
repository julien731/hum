// How Hum's records map to GitHub:
//
// - A feature is an issue, and each of its work items is a sub-issue of it.
// - An item's dependencies are GitHub's "blocked by" links.
// - Stored statuses are the `hum:` labels. Who applied a label comes from the issue's events.
// - An item's acceptance criteria are a task list in Hum's section of the issue body (see body.ts).
// - An escalation is a comment, the `hum:needs-you` label and the repository's owner as assignee.
//   A run's report is one comment on the feature's issue, edited as the run moves on.
// - A criterion marked as verified is a ticked task.
//
// A record's ref is its issue number. What people can change in GitHub (the title, the task list,
// the parent, the blockers) is read from where they would change it, so sync sees the change and
// puts the plan back. What they wouldn't touch is in the section's hidden marker.

import type { DiscoveredWork } from "../../model/records.js";
import { DiscoveredWorkSchema, type RunRecord, RunRecordSchema } from "../../model/records.js";
import {
  type Capabilities,
  type CloseReason,
  type ControlRoom,
  type Escalation,
  LABELS,
  type PlanContent,
  type ReadScope,
  type RecordContent,
  type Ref,
  type RoomRecord,
  type RoomState,
  STATUS_LABELS,
  type StoredStatus,
} from "../contract.js";
import {
  escalationComment,
  issueTitle,
  type Marker,
  noticeComment,
  readComment,
  readSection,
  recordTitle,
  runReportComment,
  type Section,
  writeSection,
} from "./body.js";
import { type GitHubClient, hasStatus, type Issue, type IssueComment, type IssueLink } from "./client.js";
import { LABEL_DEFINITIONS, labelsWithAuthors } from "./labels.js";

export interface GitHubRoomOptions {
  /** GitHub, for one repository, as one account. */
  client: GitHubClient;
  /**
   * Keeps a set of records apart from the others in the same repository: the adapter writes the
   * namespace into every record and only reads the records that carry it. The live tests give each
   * case its own, so runs in the shared sandbox don't see each other. Projects don't set one.
   */
  namespace?: string | undefined;
}

const statusLabels: readonly string[] = Object.values(STATUS_LABELS);

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const KINDS: Record<Marker["record"], string> = {
  feature: "a feature",
  item: "a work item",
  discovered: "discovered work",
};

/** An issue that is one of Hum's records. */
interface FoundRecord {
  issue: Issue;
  section: Section;
}

/**
 * Make one for each sync, or each run of a command: it remembers who can write for as long as it
 * lives, so someone who gains or loses access is seen by the next one.
 */
export class GitHubRoom implements ControlRoom {
  /** GitHub has webhooks, but nothing in Hum receives them. */
  readonly capabilities: Capabilities = { webhooks: false };

  private readonly client: GitHubClient;
  private readonly namespace: string | undefined;
  private readonly owner: string;
  private me: Promise<string> | undefined;
  private ownerKind: Promise<"user" | "organization"> | undefined;
  private readonly writers = new Map<string, Promise<boolean>>();
  /** GitHub's ID of each issue seen so far, by number. */
  private readonly ids = new Map<number, number>();
  private readonly labelsChecked = new Set<string>();

  constructor(options: GitHubRoomOptions) {
    this.client = options.client;
    this.namespace = options.namespace;
    this.owner = options.client.repository.split("/")[0] ?? "";
  }

  whoAmI(): Promise<string> {
    this.me ??= this.client.viewer();
    return this.me;
  }

  canWrite(person: string): Promise<boolean> {
    const name = person.toLowerCase();
    if (sameName(name, this.owner)) return Promise.resolve(true);
    let answer = this.writers.get(name);
    if (!answer) {
      answer = this.askPermission(name);
      this.writers.set(name, answer);
      answer.catch(() => this.writers.delete(name));
    }
    return answer;
  }

  private async askPermission(name: string): Promise<boolean> {
    try {
      const permission = await this.client.permission(name);
      return permission === "admin" || permission === "write";
    } catch (error) {
      if (!hasStatus(error, 403)) throw error;
      // GitHub only tells people who can write who else can. So the refusal answers the question
      // for the account itself, and for nobody else: guessing there would decide trust.
      if (sameName(name, await this.whoAmI())) return false;
      throw new Error(
        `GitHub won't say who can write to ${this.client.repository}: the account Hum acts as needs write access to ask.`,
        { cause: error },
      );
    }
  }

  async readState(scope?: ReadScope): Promise<RoomState> {
    const found = await this.findRecords(scope);
    const parents = await this.parentsIn(found);
    const records: RoomRecord[] = [];
    for (const { issue, section } of found) {
      records.push(await this.record(issue, section, parents.get(issue.number) ?? null));
    }
    return { records };
  }

  private async findRecords(scope: ReadScope | undefined): Promise<FoundRecord[]> {
    const found: FoundRecord[] = [];
    for (const issue of await this.client.listIssues()) {
      this.ids.set(issue.number, issue.id);
      const section = readSection(issue.body);
      if (!section || !this.holds(section.marker)) continue;
      const { marker } = section;
      if (scope && (marker.record === "discovered" || marker.feature !== scope.feature)) continue;
      found.push({ issue, section });
    }
    return found;
  }

  /** By item: its parent is the feature that lists it among its sub-issues. */
  private async parentsIn(found: readonly FoundRecord[]): Promise<Map<number, Ref>> {
    const parents = new Map<number, Ref>();
    for (const { issue, section } of found) {
      if (section.marker.record !== "feature") continue;
      for (const child of await this.client.listSubIssues(issue.number)) {
        if (this.isHere(child)) parents.set(child.number, String(issue.number));
      }
    }
    return parents;
  }

  private async record(issue: Issue, section: Section, parent: Ref | null): Promise<RoomRecord> {
    const { marker } = section;
    let content: RecordContent;
    if (marker.record === "feature") {
      const { feature, key, synced } = marker;
      content = { kind: "feature", feature, key, title: recordTitle(key, issue.title), synced };
    } else if (marker.record === "discovered") {
      content = { kind: "discovered", work: marker.work };
    } else {
      const blockers = await this.client.listBlockedBy(issue.number);
      content = {
        kind: "item",
        feature: marker.feature,
        item: marker.item,
        title: recordTitle(marker.item, issue.title),
        type: marker.type,
        criteria: section.criteria,
        parent,
        dependsOn: blockers.map((blocker) => this.refOf(blocker)),
        synced: marker.synced,
      };
    }

    const labels =
      issue.labels.length === 0 ? [] : labelsWithAuthors(issue.labels, await this.client.listLabelEvents(issue.number));
    if (marker.record === "item" && marker.blocked !== undefined) {
      const blocked = labels.find((label) => label.name === LABELS.blocked);
      if (blocked) blocked.note = marker.blocked;
    }
    const comments =
      issue.comments === 0
        ? []
        : (await this.client.listComments(issue.number)).map((comment) =>
            readComment(comment.author, comment.body, String(comment.id)),
          );

    let closed: CloseReason | undefined;
    if (issue.state === "closed") {
      // Closed as a duplicate is closed without the work being accepted, like not planned.
      closed = issue.stateReason === "not_planned" || issue.stateReason === "duplicate" ? "not-planned" : "completed";
    }
    return {
      ref: String(issue.number),
      createdBy: issue.author,
      content,
      ...(closed ? { closed } : {}),
      labels,
      comments,
      verified: marker.record === "item" ? section.ticked : [],
    };
  }

  async createRecord(content: PlanContent): Promise<Ref> {
    const { title, body } = this.compose("", content);
    // Look the links up first, so a wrong one fails before anything is created.
    const parent = content.kind === "item" && content.parent !== null ? this.numberOf(content.parent) : undefined;
    const blockers: number[] = [];
    if (content.kind === "item") {
      for (const dependency of content.dependsOn) blockers.push(await this.idOf(dependency));
    }

    const issue = await this.client.createIssue({ title, body });
    this.ids.set(issue.number, issue.id);
    if (parent !== undefined) await this.client.addSubIssue(parent, issue.id);
    for (const blocker of blockers) await this.client.addBlockedBy(issue.number, blocker);
    return String(issue.number);
  }

  async updateRecord(ref: Ref, content: PlanContent): Promise<void> {
    const issue = await this.issue(ref);
    const section = this.sectionOf(issue, content.kind);
    // What Hum and people keep in the section besides the plan's content stays: the reason of a
    // block, and the criteria already ticked.
    const blocked = section.marker.record === "item" ? section.marker.blocked : undefined;
    const { title, body } = this.compose(issue.body, content, { blocked, ticked: section.ticked });
    const changes = { ...(title === issue.title ? {} : { title }), ...(body === issue.body ? {} : { body }) };
    if (Object.keys(changes).length > 0) await this.client.updateIssue(issue.number, changes);
    if (content.kind !== "item") return;
    await this.putUnder(issue, content.parent);
    await this.linkBlockers(issue, content.dependsOn);
  }

  /** Makes an item's issue a sub-issue of `wanted`, or of no issue here when that is null. */
  private async putUnder(issue: Issue, wanted: Ref | null): Promise<void> {
    const parent = await this.client.parentOf(issue.number);
    if (wanted === null) {
      if (parent && this.isHere(parent)) await this.client.removeSubIssue(parent.number, issue.id);
      return;
    }
    if (parent && this.refOf(parent) === wanted) return;
    await this.client.addSubIssue(this.numberOf(wanted), issue.id);
  }

  private async linkBlockers(issue: Issue, wanted: readonly Ref[]): Promise<void> {
    const blockers = await this.client.listBlockedBy(issue.number);
    // Remove before adding: GitHub refuses a link that would close a circle, even for a moment.
    for (const blocker of blockers) {
      if (!wanted.includes(this.refOf(blocker))) await this.client.removeBlockedBy(issue.number, blocker.id);
    }
    const linked = new Set(blockers.map((blocker) => this.refOf(blocker)));
    for (const dependency of wanted) {
      if (!linked.has(dependency)) await this.client.addBlockedBy(issue.number, await this.idOf(dependency));
    }
  }

  async closeRecord(ref: Ref, reason: CloseReason): Promise<void> {
    await this.client.updateIssue(this.numberOf(ref), {
      state: "closed",
      stateReason: reason === "completed" ? "completed" : "not_planned",
    });
  }

  async reopenRecord(ref: Ref): Promise<void> {
    await this.client.updateIssue(this.numberOf(ref), { state: "open" });
  }

  async comment(ref: Ref, body: string): Promise<void> {
    await this.client.createComment(this.numberOf(ref), noticeComment(body));
  }

  async setStatus(item: Ref, status: StoredStatus | undefined): Promise<void> {
    const issue = await this.issue(item);
    const section = this.sectionOf(issue, "item");
    // GitHub lets people with the triage role change labels. Hum doesn't trust them, so it refuses
    // to change a status as one of them, the way every control room must.
    if (!(await this.mayChange(issue))) {
      throw new Error(`${await this.whoAmI()} can't change issue #${issue.number}: it belongs to ${issue.author}.`);
    }

    const { marker } = section;
    const reason = status?.status === "blocked" ? status.reason : undefined;
    if (marker.record === "item" && marker.blocked !== reason) {
      const { blocked: _, ...rest } = marker;
      const next: Marker = reason === undefined ? rest : { ...rest, blocked: reason };
      const body = writeSection(issue.body, { marker: next, criteria: section.criteria, ticked: section.ticked });
      await this.client.updateIssue(issue.number, { body });
    }
    const label = status ? STATUS_LABELS[status.status] : undefined;
    for (const name of issue.labels) {
      if (statusLabels.includes(name) && name !== label) await this.client.removeLabel(issue.number, name);
    }
    if (label) await this.applyAsMine(issue, label);
  }

  async postEscalation(item: Ref, escalation: Escalation): Promise<void> {
    const issue = await this.issue(item);
    this.sectionOf(issue, "item");
    await this.client.createComment(issue.number, escalationComment(escalation));
    await this.applyAsMine(issue, LABELS.needsYou);
    // Assigning is what makes GitHub notify. An organization can't be assigned, so there the
    // label alone shows the question.
    this.ownerKind ??= this.client.ownerKind();
    const assigned = issue.assignees.some((assignee) => sameName(assignee, this.owner));
    if (!assigned && (await this.ownerKind) === "user") {
      await this.client.addAssignees(issue.number, [this.owner]);
    }
  }

  async closeEscalation(item: Ref, escalation: Ref): Promise<void> {
    const issue = await this.issue(item);
    this.sectionOf(issue, "item");
    // The triage role can take a label off, and Hum doesn't trust it: see `setStatus`.
    if (!(await this.mayChange(issue))) {
      throw new Error(`${await this.whoAmI()} can't change issue #${issue.number}: it belongs to ${issue.author}.`);
    }
    const comment = await this.commentOf(issue, escalation);
    const asked = comment && readComment(comment.author, comment.body, escalation);
    if (!comment || asked?.kind !== "escalation") {
      throw new Error(`There is no question ${escalation} on issue #${issue.number}.`);
    }
    if (!asked.closed) {
      await this.client.updateComment(comment.id, escalationComment({ id: asked.id, question: asked.body }, true));
    }
    const label = issue.labels.find((name) => sameName(name, LABELS.needsYou));
    if (label !== undefined) await this.client.removeLabel(issue.number, label);
  }

  async postRunReport(feature: Ref, run: RunRecord, replaces?: Ref): Promise<void> {
    const issue = await this.issue(feature);
    this.sectionOf(issue, "feature");
    const report = RunRecordSchema.parse(run);
    if (replaces === undefined) {
      await this.client.createComment(issue.number, runReportComment(report));
      return;
    }
    const comment = await this.commentOf(issue, replaces);
    const earlier = comment && readComment(comment.author, comment.body, replaces);
    if (!comment || earlier?.kind !== "run-report" || earlier.run.id !== report.id) {
      throw new Error(`There is no report of run ${report.id} to replace on issue #${issue.number}.`);
    }
    await this.client.updateComment(comment.id, runReportComment(report));
  }

  async markVerified(item: Ref, criteria: readonly string[]): Promise<void> {
    const issue = await this.issue(item);
    const section = this.sectionOf(issue, "item");
    const unknown = criteria.filter((id) => !section.criteria.some((criterion) => criterion.id === id));
    if (unknown.length > 0) throw new Error(`Issue #${issue.number} has no criterion ${unknown.join(", ")}.`);
    const ticked = [...new Set([...section.ticked, ...criteria])];
    const body = writeSection(issue.body, { marker: section.marker, criteria: section.criteria, ticked });
    if (body !== issue.body) await this.client.updateIssue(issue.number, { body });
  }

  async fileDiscoveredWork(work: DiscoveredWork): Promise<Ref> {
    const filed = DiscoveredWorkSchema.parse(work);
    const marker: Marker = { record: "discovered", work: filed, ...this.mark() };
    const body = writeSection("", { marker });
    const back = readSection(body)?.marker;
    const readsBack = back?.record === "discovered" && JSON.stringify(back.work) === JSON.stringify(filed);
    if (!readsBack || /[\r\n]/.test(filed.title)) {
      throw new Error(
        `Hum can't file "${filed.title}" in GitHub so that it reads back the same. Check its title for line breaks and its description for a code block that never closes.`,
      );
    }
    const issue = await this.client.createIssue({ title: filed.title, body });
    this.ids.set(issue.number, issue.id);
    const labels = [
      LABELS.discovered,
      ...(filed.kind === "problem" ? [LABELS.problem] : []),
      ...(filed.kind === "defect" ? [LABELS.defect] : []),
    ];
    for (const label of labels) await this.ensureLabel(label);
    await this.client.addLabels(issue.number, labels);
    return String(issue.number);
  }

  private mark(): { namespace?: string } {
    return this.namespace === undefined ? {} : { namespace: this.namespace };
  }

  /** Whether a record is one this adapter reads: its namespace is the adapter's, or neither has one. */
  private holds(marker: Marker): boolean {
    return marker.namespace === this.namespace;
  }

  private isHere(link: IssueLink): boolean {
    return sameName(link.repository, this.client.repository);
  }

  /** An issue in this repository is named by its number, one elsewhere by `owner/name#number`. */
  private refOf(link: IssueLink): Ref {
    return this.isHere(link) ? String(link.number) : `${link.repository}#${link.number}`;
  }

  private numberOf(ref: Ref): number {
    if (!/^\d+$/.test(ref)) throw new Error(`There is no record ${ref} in ${this.client.repository}.`);
    return Number(ref);
  }

  private async issue(ref: Ref): Promise<Issue> {
    const number = this.numberOf(ref);
    try {
      const issue = await this.client.getIssue(number);
      this.ids.set(issue.number, issue.id);
      return issue;
    } catch (error) {
      if (hasStatus(error, 404)) throw new Error(`There is no issue #${number} in ${this.client.repository}.`);
      throw error;
    }
  }

  /** A comment of an issue, by the ref a read gave it. */
  private async commentOf(issue: Issue, ref: Ref): Promise<IssueComment | undefined> {
    return (await this.client.listComments(issue.number)).find((comment) => String(comment.id) === ref);
  }

  private async idOf(ref: Ref): Promise<number> {
    return this.ids.get(this.numberOf(ref)) ?? (await this.issue(ref)).id;
  }

  /** Hum's section of an issue, which must be a record of the given kind. */
  private sectionOf(issue: Issue, kind: Marker["record"]): Section {
    const section = readSection(issue.body);
    if (!section || !this.holds(section.marker)) {
      throw new Error(`Issue #${issue.number} isn't one of Hum's records.`);
    }
    if (section.marker.record !== kind) {
      throw new Error(`Issue #${issue.number} is ${KINDS[section.marker.record]}, not ${KINDS[kind]}.`);
    }
    return section;
  }

  /** `body` is the issue's current body. */
  private compose(
    body: string,
    content: PlanContent,
    keep: { blocked?: string | undefined; ticked?: readonly string[] } = {},
  ): { title: string; body: string } {
    const id = content.kind === "feature" ? content.key : content.item;
    const criteria =
      content.kind === "item" ? content.criteria.map(({ id, title, text }) => ({ id, title, text })) : [];
    const marker: Marker =
      content.kind === "feature"
        ? { record: "feature", feature: content.feature, key: content.key, synced: content.synced, ...this.mark() }
        : {
            record: "item",
            feature: content.feature,
            item: content.item,
            type: content.type,
            synced: content.synced,
            ...(keep.blocked === undefined ? {} : { blocked: keep.blocked }),
            ...this.mark(),
          };
    const written = writeSection(body, { marker, criteria, ticked: keep.ticked ?? [] });

    // Sync compares what it reads with the plan. If what Hum writes didn't read back the same,
    // every sync would see a change, put the plan back and comment on it, forever. So refuse.
    const back = readSection(written);
    const plain = content.title === content.title.trim() && !/[\r\n]/.test(content.title);
    if (!back || !plain || JSON.stringify(back.criteria) !== JSON.stringify(criteria)) {
      throw new Error(
        `Hum can't write ${id} to GitHub so that it reads back as the plan words it. Check its title and its acceptance criteria for line breaks.`,
      );
    }
    return { title: issueTitle(id, content.title), body: written };
  }

  /** People may change their own records, and anyone's if they have write access. */
  private async mayChange(issue: Issue): Promise<boolean> {
    const me = await this.whoAmI();
    return sameName(issue.author, me) || (await this.canWrite(me));
  }

  /**
   * Leaves a label on an issue as applied by this account. A label someone else put there is taken
   * off and put back, since GitHub keeps a label's first applier otherwise, and Hum's label would
   * then be dropped with an outsider's. An account that may not change the record leaves it alone.
   */
  private async applyAsMine(issue: Issue, name: string): Promise<void> {
    if (issue.labels.some((label) => sameName(label, name))) {
      const events = await this.client.listLabelEvents(issue.number);
      const by = labelsWithAuthors([name], events)[0]?.by ?? "";
      if (sameName(by, await this.whoAmI()) || !(await this.mayChange(issue))) return;
      await this.client.removeLabel(issue.number, name);
    } else {
      await this.ensureLabel(name);
    }
    await this.client.addLabels(issue.number, [name]);
  }

  private async ensureLabel(name: string): Promise<void> {
    if (this.labelsChecked.has(name)) return;
    const definition = LABEL_DEFINITIONS.find((label) => label.name === name);
    if (definition && !(await this.client.hasLabel(name))) {
      try {
        await this.client.createLabel(definition);
      } catch (error) {
        // Someone created it in the meantime.
        if (!hasStatus(error, 422)) throw error;
      }
    }
    this.labelsChecked.add(name);
  }
}

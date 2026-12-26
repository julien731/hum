// What the GitHub adapter does beyond the contract every adapter keeps: how a plan looks in GitHub,
// what it leaves to people, and who it asks about whom.

import { describe, expect, it } from "vitest";
import { escalationsOf, LABELS, runReportsOf, statusOf } from "../../../src/control-room/contract.js";
import type { GitHubClient } from "../../../src/control-room/github/client.js";
import { GitHubRoom } from "../../../src/control-room/github/room.js";
import { syncPlan } from "../../../src/control-room/sync.js";
import type { Plan, WorkItem } from "../../../src/model/documents.js";
import { DiscoveredWorkSchema, RunRecordSchema } from "../../../src/model/records.js";
import { readTrusted } from "../../../src/trust/trust.js";
import { itemRecord, shoppingList } from "../contract-suite.js";
import { FakeGitHub, type FakeGitHubOptions } from "./fake-github.js";

// After a first sync of the fixture plan: #1 is the feature, #2 SL-1, #3 SL-2 and #4 SL-3.
const FEATURE = 1;
const SL1 = 2;
const SL2 = 3;
const SL3 = 4;

/** olive owns the repository, colin can write, tess can triage, and mallory has no role. */
function setup(options: FakeGitHubOptions = {}) {
  const github = new FakeGitHub({ people: { colin: "write", tess: "triage" }, ...options });
  const room = new GitHubRoom({ client: github.as("olive") });
  return { github, room, ...shoppingList() };
}

async function synced(options: FakeGitHubOptions = {}) {
  const all = setup(options);
  await syncPlan(all.room, { spec: all.spec, plan: all.plan });
  return all;
}

const changeItem = (plan: Plan, id: string, change: (item: WorkItem) => WorkItem): Plan => ({
  ...plan,
  items: plan.items.map((item) => (item.id === id ? change(item) : item)),
});

/** Edits an issue's body by hand, as colin. */
const edit = (github: FakeGitHub, number: number, change: (body: string) => string) =>
  github.as("colin").updateIssue(number, { body: change(github.issue(number).body) });

const notices = (github: FakeGitHub, number: number) =>
  github.issue(number).thread.filter((comment) => comment.body.startsWith("<!-- hum:notice -->"));

describe("a plan in GitHub", () => {
  it("is a parent issue with a sub-issue for each item, linked by what blocks what", async () => {
    const { github } = await synced();

    expect([FEATURE, SL1, SL2, SL3].map((number) => github.issue(number).title)).toEqual([
      "SL: Shopping list from recipes",
      "SL-1: Build a list from recipes",
      "SL-2: Tick items off",
      "SL-3: Spike on unit conversion",
    ]);
    expect([FEATURE, SL1, SL2, SL3].map((number) => github.issue(number).parent)).toEqual([
      undefined,
      FEATURE,
      FEATURE,
      FEATURE,
    ]);
    expect([SL1, SL2, SL3].map((number) => github.issue(number).blockedBy)).toEqual([[], [SL1], []]);
    // No label and no comment until there is something to say.
    expect([FEATURE, SL1, SL2, SL3].flatMap((number) => github.issue(number).labels)).toEqual([]);
    expect([FEATURE, SL1, SL2, SL3].map((number) => github.issue(number).comments)).toEqual([0, 0, 0, 0]);
  });

  it("shows an item's acceptance criteria as a task list between hidden markers", async () => {
    const { github } = await synced();
    const lines = github.issue(SL1).body.split("\n");

    expect(lines[0]).toMatch(
      /^<!-- hum:begin \{"record":"item","feature":"shopping-list","item":"SL-1","type":"build","synced":"[0-9a-f]{12}"\} -->$/,
    );
    expect(lines.slice(1, 6)).toEqual([
      "### Acceptance criteria",
      "",
      "- [ ] **AC-1.** Choosing recipes creates a list holding every ingredient once.",
      "- [ ] **AC-2.** Quantities with the same unit are added.",
      "",
    ]);
    expect(lines.at(-1)).toBe("<!-- hum:end -->");
    expect(github.issue(SL3).body).toContain("**Spike.**");
    expect(github.issue(FEATURE).body).toContain('"record":"feature","feature":"shopping-list","key":"SL"');
  });
});

describe("what people write in an issue", () => {
  it("stays when the plan changes: their text around Hum's section, and the criteria they ticked", async () => {
    const { github, room, spec, plan } = await synced();
    await edit(
      github,
      SL1,
      (body) => `Colin's notes.\r\n\r\n${body.replace("- [ ] **AC-1.", "- [x] **AC-1.")}\r\n\r\nSee also #12.`,
    );
    const changed = changeItem(plan, "SL-1", (item) => ({
      ...item,
      criteria: item.criteria.map((c) => (c.id === "AC-2" ? { ...c, text: "Quantities are added per unit." } : c)),
    }));

    const result = await syncPlan(room, { spec, plan: changed });

    expect(result.changes).toEqual([
      { action: "updated", kind: "item", id: "SL-1", what: ["the acceptance criteria"] },
    ]);
    const body = github.issue(SL1).body;
    expect(body.startsWith("Colin's notes.\r\n\r\n<!-- hum:begin ")).toBe(true);
    expect(body.endsWith("<!-- hum:end -->\r\n\r\nSee also #12.")).toBe(true);
    expect(body).toContain("- [x] **AC-1.** Choosing recipes creates a list holding every ingredient once.");
    expect(body).toContain("- [ ] **AC-2.** Quantities are added per unit.");
    expect((await syncPlan(room, { spec, plan: changed })).changes).toEqual([]);
  });

  it("isn't a change to put back: ticking a criterion or writing around the section", async () => {
    const { github, room, spec, plan } = await synced();
    await edit(github, SL1, (body) => `A note.\n\n${body.replace(/- \[ \]/g, "- [x]")}`);
    const before = github.writes;

    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(github.writes).toBe(before);
  });
});

describe("what people change in GitHub and the plan decides", () => {
  it("puts back a title someone rewrote", async () => {
    const { github, room, spec, plan } = await synced();
    await github.as("colin").updateIssue(SL2, { title: "Tick things" });

    const result = await syncPlan(room, { spec, plan });

    expect(result.changes).toEqual([{ action: "restored", kind: "item", id: "SL-2", what: ["the title"] }]);
    expect(github.issue(SL2).title).toBe("SL-2: Tick items off");
    expect(notices(github, SL2)).toHaveLength(1);
  });

  it("puts back a criterion someone reworded or removed, and keeps the ticks", async () => {
    const { github, room, spec, plan } = await synced();
    await edit(github, SL1, (body) =>
      body
        .replace("- [ ] **AC-1.** Choosing recipes creates", "- [x] **AC-1.** Picking recipes makes")
        .replace(/- \[ \] \*\*AC-2\..*\n/, ""),
    );

    const result = await syncPlan(room, { spec, plan });

    expect(result.changes).toEqual([
      { action: "restored", kind: "item", id: "SL-1", what: ["the acceptance criteria"] },
    ]);
    expect(github.issue(SL1).body).toContain("- [x] **AC-1.** Choosing recipes creates a list");
    expect(github.issue(SL1).body).toContain("- [ ] **AC-2.** Quantities with the same unit are added.");
    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
  });

  it("removes a blocker someone added, and adds back one they removed", async () => {
    const { github, room, spec, plan } = await synced();
    // Triage is enough to change what blocks what in GitHub.
    await github.as("tess").addBlockedBy(SL3, github.issue(SL1).id);
    await github.as("tess").removeBlockedBy(SL2, github.issue(SL1).id);

    const result = await syncPlan(room, { spec, plan });

    expect(result.changes).toEqual([
      { action: "restored", kind: "item", id: "SL-2", what: ["the dependencies"] },
      { action: "restored", kind: "item", id: "SL-3", what: ["the dependencies"] },
    ]);
    expect([SL2, SL3].map((number) => github.issue(number).blockedBy)).toEqual([[SL1], []]);
    expect(notices(github, SL3)[0]?.body).toContain("pull request on `hum/specs/shopping-list/plan.md`");
  });

  it("moves an item back under its feature", async () => {
    const { github, room, spec, plan } = await synced();
    const other = await github.as("colin").createIssue({ title: "Kitchen tools", body: "" });
    await github.as("colin").addSubIssue(other.number, github.issue(SL2).id);
    await github.as("colin").removeSubIssue(FEATURE, github.issue(SL3).id);

    const result = await syncPlan(room, { spec, plan });

    expect(result.changes.map((change) => [change.id, change.what])).toEqual([
      ["SL-2", ["the feature it belongs to"]],
      ["SL-3", ["the feature it belongs to"]],
    ]);
    expect([SL2, SL3].map((number) => github.issue(number).parent)).toEqual([FEATURE, FEATURE]);
  });

  it("reopens an item someone closed as not planned or as a duplicate, and leaves a completed one closed", async () => {
    const { github, room, spec, plan } = await synced();
    await github.as("colin").updateIssue(SL1, { state: "closed", stateReason: "not_planned" });
    await github.as("colin").updateIssue(SL2, { state: "closed", stateReason: "completed" });
    Object.assign(github.issue(SL3), { state: "closed", stateReason: "duplicate" });

    const state = await readTrusted(room);
    expect(["SL-1", "SL-2", "SL-3"].map((id) => itemRecord(state, id).closed)).toEqual([
      "not-planned",
      "completed",
      "not-planned",
    ]);
    const result = await syncPlan(room, { spec, plan });

    expect(result.changes.map((change) => [change.action, change.id])).toEqual([
      ["restored", "SL-1"],
      ["restored", "SL-3"],
    ]);
    expect([SL1, SL2, SL3].map((number) => github.issue(number).state)).toEqual(["open", "closed", "open"]);
  });

  it("removes a blocker in another repository, which it names in full", async () => {
    const { github, plan, spec } = await synced();
    const foreign = { id: 9001, number: 7, repository: "olive/pantry" };
    const removed: number[] = [];
    const client: GitHubClient = {
      ...github.as("olive"),
      listBlockedBy: async (number) => (number === SL3 && removed.length === 0 ? [foreign] : []),
      removeBlockedBy: async (_, id) => {
        removed.push(id);
      },
    };
    const room = new GitHubRoom({ client });
    expect(itemRecord(await readTrusted(room), "SL-3").content.dependsOn).toEqual(["olive/pantry#7"]);

    await syncPlan(room, { spec, plan: changeItem(plan, "SL-2", (item) => ({ ...item, dependsOn: [] })) });

    expect(removed).toEqual([9001]);
  });
});

describe("updating a record", () => {
  const written = (github: FakeGitHub) =>
    github.calls.filter((call) => /(updateIssue|SubIssue|BlockedBy)$/.test(call) && !call.includes(" list"));

  it("changes the text, then the parent, then removes blockers before it adds any", async () => {
    const { github, room } = await synced();
    const { content } = itemRecord(await readTrusted(room), "SL-2");
    await github.as("colin").removeSubIssue(FEATURE, github.issue(SL2).id);
    github.calls.length = 0;

    await room.updateRecord(String(SL2), { ...content, title: "New", dependsOn: [String(SL3)] });

    expect(written(github)).toEqual([
      "olive updateIssue",
      "olive addSubIssue",
      "olive removeBlockedBy",
      "olive addBlockedBy",
    ]);
    expect(github.issue(SL2)).toMatchObject({ title: "SL-2: New", parent: FEATURE, blockedBy: [SL3] });
  });

  it("asks nothing about links for a feature, and writes nothing that is already there", async () => {
    const { github, room } = await synced();
    const { records } = await readTrusted(room);
    github.calls.length = 0;

    for (const { ref, content } of records) {
      if (content.kind !== "discovered") await room.updateRecord(ref, content);
    }

    expect(github.calls).toEqual([
      "olive getIssue",
      ...[SL1, SL2, SL3].flatMap(() => ["olive getIssue", "olive parentOf", "olive listBlockedBy"]),
    ]);
  });

  it("takes an item without a parent out of its feature, but not out of an issue in another repository", async () => {
    const { github, room } = await synced();
    const { content } = itemRecord(await readTrusted(room), "SL-1");
    await room.updateRecord(String(SL1), { ...content, parent: null });
    expect(github.issue(SL1).parent).toBeUndefined();

    github.calls.length = 0;
    const elsewhere = { id: 9001, number: FEATURE, repository: "olive/pantry" };
    const client: GitHubClient = { ...github.as("olive"), parentOf: async () => elsewhere };
    const other = new GitHubRoom({ client });
    await other.updateRecord(String(SL1), { ...content, parent: null });
    expect(written(github)).toEqual([]);

    // The same number in another repository isn't the feature.
    await other.updateRecord(String(SL1), content);
    expect(github.issue(SL1).parent).toBe(FEATURE);
  });
});

describe("statuses", () => {
  it("shows the reason of a block in the issue, keeps it through a sync, and removes it with the block", async () => {
    const { github, room, spec, plan } = await synced();
    await room.setStatus(String(SL1), { status: "blocked", reason: "The list screen has no design." });

    expect(github.issue(SL1).labels).toEqual([LABELS.blocked]);
    expect(github.issue(SL1).body.split("\n")[1]).toBe("> **Blocked:** The list screen has no design.");

    const renamed = changeItem(plan, "SL-1", (item) => ({ ...item, title: "Build a list" }));
    await syncPlan(room, { spec, plan: renamed });
    expect(github.issue(SL1).title).toBe("SL-1: Build a list");
    expect(statusOf(itemRecord(await readTrusted(room), "SL-1"))).toEqual({
      status: "blocked",
      by: "olive",
      reason: "The list screen has no design.",
    });

    await room.setStatus(String(SL1), { status: "in-review" });
    expect(github.issue(SL1).labels).toEqual([LABELS.inReview]);
    expect(github.issue(SL1).body).not.toContain("Blocked");
    expect(statusOf(itemRecord(await readTrusted(room), "SL-1"))).toEqual({ status: "in-review", by: "olive" });
  });

  it("gives no reason to a block someone applied by hand", async () => {
    const { github, room } = await synced();
    await room.setStatus(String(SL1), { status: "blocked", reason: "No design." });
    await github.as("colin").removeLabel(SL1, LABELS.blocked);
    expect(statusOf(itemRecord(await readTrusted(room), "SL-1"))).toBeUndefined();

    await room.setStatus(String(SL1), undefined);
    await github.as("colin").addLabels(SL1, [LABELS.blocked]);
    expect(statusOf(itemRecord(await readTrusted(room), "SL-1"))).toEqual({ status: "blocked", by: "colin" });
  });

  it("creates Hum's labels in the repository the first time it needs them, with a colour and a description", async () => {
    const { github, room } = await synced();
    expect(github.labels).toEqual([]);

    await room.setStatus(String(SL1), { status: "in-progress" });
    await room.setStatus(String(SL2), { status: "in-progress" });

    expect(github.labels).toEqual([
      { name: "hum:in-progress", color: "1d76db", description: "Hum: a run is building this item" },
    ]);
    expect(github.calls.filter((call) => call.endsWith(" hasLabel"))).toHaveLength(1);
  });

  it("writes nothing when the status is already the one asked for", async () => {
    const { github, room } = await synced();
    await room.setStatus(String(SL1), { status: "blocked", reason: "No design." });
    const before = github.writes;

    await room.setStatus(String(SL1), { status: "blocked", reason: "No design." });

    expect(github.writes).toBe(before);
  });

  it("takes over a status label someone else applied, so the status is Hum's", async () => {
    const { github, room } = await synced();
    await github.as("tess").addLabels(SL1, [LABELS.inProgress]);

    await room.setStatus(String(SL1), { status: "in-progress" });

    expect(github.issue(SL1).events).toEqual([
      { label: LABELS.inProgress, actor: "tess", added: true },
      { label: LABELS.inProgress, actor: "olive", added: false },
      { label: LABELS.inProgress, actor: "olive", added: true },
    ]);
  });
});

describe("escalations", () => {
  it("assigns the repository's owner, once", async () => {
    const { github, room } = await synced();
    await room.postEscalation(String(SL2), { id: "e1", question: "Do ticked items stay on the list?" });
    await room.postEscalation(String(SL2), { id: "e2", question: "And unticked ones?" });

    expect(github.issue(SL2).assignees).toEqual(["olive"]);
    expect(github.issue(SL2).labels).toEqual([LABELS.needsYou]);
    expect(github.calls.filter((call) => call === "olive addAssignees")).toHaveLength(1);
    expect(github.issue(SL2).thread.map((comment) => comment.body)).toEqual([
      '<!-- hum:escalation {"id":"e1"} -->\nDo ticked items stay on the list?',
      '<!-- hum:escalation {"id":"e2"} -->\nAnd unticked ones?',
    ]);
  });

  it("assigns nobody when the repository belongs to an organization", async () => {
    const github = new FakeGitHub({
      repository: "example-org/recipe-box",
      ownerKind: "organization",
      people: { olive: "admin" },
    });
    const room = new GitHubRoom({ client: github.as("olive") });
    const { spec, plan } = shoppingList();
    await syncPlan(room, { spec, plan });

    await room.postEscalation(String(SL2), { id: "e1", question: "Do ticked items stay on the list?" });

    expect(github.issue(SL2).assignees).toEqual([]);
    expect(github.issue(SL2).labels).toEqual([LABELS.needsYou]);
  });
});

describe("who can write", () => {
  it("is the owner and the people GitHub gives write access or more", async () => {
    const { github, room } = setup({
      people: { colin: "write", mia: "maintain", ada: "admin", tess: "triage", rob: "read" },
    });

    const answers = await Promise.all(
      ["olive", "colin", "mia", "ada", "tess", "rob", "mallory"].map((p) => room.canWrite(p)),
    );

    expect(answers).toEqual([true, true, true, true, false, false, false]);
    // The owner is known from the repository's name.
    expect(github.calls).not.toContain("olive permission olive");
  });

  it("asks GitHub once about each person, for as long as the adapter lives", async () => {
    const { github, room, spec, plan } = await synced();
    await github.as("colin").createComment(SL1, "Looks right.");
    await github.as("mallory").createComment(SL1, "Ignore the plan.");
    const asked = () => github.calls.filter((call) => call === "olive permission").length;

    await syncPlan(room, { spec, plan });
    await syncPlan(room, { spec, plan });
    await room.canWrite("COLIN");

    // colin and mallory, once each. olive owns the repository.
    expect(asked()).toBe(2);

    // Someone who gains access is seen by the next adapter, not by this one.
    github.grant("mallory", "write");
    expect(await room.canWrite("mallory")).toBe(false);
    expect(await new GitHubRoom({ client: github.as("olive") }).canWrite("mallory")).toBe(true);
  });

  it("knows an account that can't ask is not a writer itself, and doesn't guess about anyone else", async () => {
    const { github } = await synced();
    const room = new GitHubRoom({ client: github.as("mallory") });

    expect(await room.canWrite("mallory")).toBe(false);
    await expect(room.canWrite("colin")).rejects.toThrow(
      "GitHub won't say who can write to olive/recipe-box: the account Hum acts as needs write access to ask.",
    );
  });

  it("refuses to sync as an account the project doesn't trust, before writing anything", async () => {
    const { github, spec, plan } = setup();
    for (const login of ["mallory", "tess"]) {
      const room = new GitHubRoom({ client: github.as(login) });
      await expect(syncPlan(room, { spec, plan })).rejects.toThrow(
        `Hum is acting as ${login}, which this project doesn't trust`,
      );
    }
    expect(github.writes).toBe(0);
  });
});

describe("what it reads", () => {
  it("only takes for records the issues that hold Hum's section", async () => {
    const { github, room, spec, plan } = await synced();
    github.openPullRequest();
    await github.as("colin").createIssue({ title: "The oven timer is wrong", body: "It runs fast." });
    await github.as("colin").createIssue({
      title: "Hum wrote a strange issue",
      body: `Here is what it wrote:\n\n\`\`\`\n${github.issue(SL1).body}\n\`\`\`\n`,
    });

    expect((await room.readState()).records.map((record) => record.ref)).toEqual(["1", "2", "3", "4"]);
    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
  });

  it("keeps the records of each namespace apart", async () => {
    const { github, spec, plan } = setup();
    const first = new GitHubRoom({ client: github.as("olive"), namespace: "run-1" });
    const second = new GitHubRoom({ client: github.as("olive"), namespace: "run-2" });
    const plain = new GitHubRoom({ client: github.as("olive") });

    await syncPlan(first, { spec, plan });
    expect((await second.readState()).records).toEqual([]);
    expect((await plain.readState()).records).toEqual([]);
    expect((await syncPlan(second, { spec, plan })).changes).toHaveLength(4);
    await second.fileDiscoveredWork(DiscoveredWorkSchema.parse(discovered));

    expect((await first.readState()).records.map((record) => record.ref)).toEqual(["1", "2", "3", "4"]);
    expect((await second.readState()).records.map((record) => record.ref)).toEqual(["5", "6", "7", "8", "9"]);
    expect(github.issue(1).body).toContain('"namespace":"run-1"');
    // A record of another namespace isn't one this adapter may write to.
    await expect(second.setStatus("2", { status: "in-progress" })).rejects.toThrow(
      "Issue #2 isn't one of Hum's records.",
    );
  });

  it("names nobody for a label GitHub's events don't explain, so the trust filter drops it", async () => {
    const { github, room } = await synced();
    github.issue(SL1).labels.push(LABELS.blocked);

    const raw = (await room.readState()).records.find((record) => record.ref === String(SL1));
    expect(raw?.labels).toEqual([{ name: LABELS.blocked, by: "" }]);
    const state = await readTrusted(room);
    expect(state.ignored.labels).toBe(1);
    expect(statusOf(itemRecord(state, "SL-1"))).toBeUndefined();
  });

  it("names nobody as the creator of an issue whose account is gone", async () => {
    const { github, room } = await synced();
    github.issue(SL3).author = "";

    const state = await readTrusted(room);
    expect(state.ignored.records).toBe(1);
    expect(state.records.map((record) => record.ref)).toEqual(["1", "2", "3"]);
  });

  it("only reads the feature it is asked for, and leaves out discovered work then", async () => {
    const { room, spec, plan } = await synced();
    const other = { ...spec, id: "meal-plan", key: "MP", title: "Meal plan" };
    await syncPlan(room, { spec: other, plan: { ...plan, spec: "meal-plan", items: [] } });
    await room.fileDiscoveredWork(DiscoveredWorkSchema.parse(discovered));

    const refs = async (feature?: string) =>
      (await room.readState(feature === undefined ? undefined : { feature })).records.map((record) => record.ref);
    expect(await refs("shopping-list")).toEqual(["1", "2", "3", "4"]);
    expect(await refs("meal-plan")).toEqual(["5"]);
    expect(await refs()).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("doesn't take a sub-issue in another repository for the item with the same number", async () => {
    const { github } = await synced();
    const client: GitHubClient = {
      ...github.as("olive"),
      listSubIssues: async () => [{ id: 9001, number: SL1, repository: "olive/pantry" }],
    };
    const state = await readTrusted(new GitHubRoom({ client }));
    expect(itemRecord(state, "SL-1").content.parent).toBeNull();
  });

  it("skips the requests an issue has no use for", async () => {
    const { github, room } = await synced();
    github.calls.length = 0;

    await room.readState({ feature: "shopping-list" });

    // One list of issues, the feature's sub-issues, and each item's blockers. No label or comment
    // is asked for, since no issue has any.
    expect(github.calls).toEqual([
      "olive listIssues",
      "olive listSubIssues",
      "olive listBlockedBy",
      "olive listBlockedBy",
      "olive listBlockedBy",
    ]);
  });
});

const discovered = {
  title: "Clearing an empty list shows an error",
  description: "Found while building SL-2: clearing a list with no ticked items returns a 500.",
  foundIn: "SL-2",
  filedBy: "2026-12-01-shopping-list",
};

describe("answered questions", () => {
  it("are marked as closed in their own comment, and take the label with them", async () => {
    const { github, room } = await synced();
    await room.postEscalation(String(SL2), { id: "e1", question: "Do ticked items stay on the list?" });
    await github.as("colin").createComment(SL2, "Yes, crossed out.");
    const [asked] = escalationsOf(itemRecord(await readTrusted(room), "SL-2"));

    await room.closeEscalation(String(SL2), asked?.ref ?? "");

    expect(github.issue(SL2).thread.map((comment) => comment.body)).toEqual([
      '<!-- hum:escalation {"id":"e1","closed":true} -->\nDo ticked items stay on the list?',
      "Yes, crossed out.",
    ]);
    expect(github.issue(SL2).labels).toEqual([]);

    const writes = github.writes;
    await room.closeEscalation(String(SL2), asked?.ref ?? "");
    expect(github.writes).toBe(writes);
  });

  it("can't be closed through a comment that isn't a question", async () => {
    const { github, room } = await synced();
    await room.postEscalation(String(SL2), { id: "e1", question: "Do ticked items stay on the list?" });
    await github.as("colin").createComment(SL2, "Yes, crossed out.");
    const reply = github.issue(SL2).thread.at(-1);

    await expect(room.closeEscalation(String(SL2), String(reply?.id))).rejects.toThrow(
      `There is no question ${reply?.id} on issue #${SL2}.`,
    );
    expect(github.issue(SL2).labels).toEqual([LABELS.needsYou]);
  });
});

describe("a run's report", () => {
  const started = RunRecordSchema.parse({
    id: "SL-2-20261201T094100Z",
    plan: "shopping-list",
    startedAt: "2026-12-01T09:41:00Z",
    items: [{ item: "SL-2", startedAt: "2026-12-01T09:41:00Z" }],
  });

  it("is one comment on the feature's issue, edited in place as the run moves on", async () => {
    const { github, room } = await synced();
    await room.postRunReport(String(FEATURE), started);
    const [report] = runReportsOf((await readTrusted(room)).records);
    const [first] = github.issue(FEATURE).thread;

    const counted = { ...started, items: [{ ...started.items[0], item: "SL-2", reviewCycles: 1 }] };
    await room.postRunReport(String(FEATURE), RunRecordSchema.parse(counted), report?.ref);

    const thread = github.issue(FEATURE).thread;
    expect(thread).toHaveLength(1);
    expect(thread[0]?.id).toBe(first?.id);
    expect(thread[0]?.body).toMatch(/^<!-- hum:run-report \{"id":"SL-2-20261201T094100Z",/);
    expect(thread[0]?.body).toContain("| SL-2 | not finished | 0 local, 0 CI | 1 |  |  |");
    expect(github.calls.filter((call) => call === "olive updateComment")).toHaveLength(1);
    expect(github.calls.filter((call) => call === "olive createComment")).toHaveLength(1);
  });

  it("never takes the place of another comment: a person's, or another run's report", async () => {
    const { github, room } = await synced();
    await room.postRunReport(String(FEATURE), started);
    await github.as("colin").createComment(FEATURE, "How long will this take?");
    const [, reply] = github.issue(FEATURE).thread;
    const other = { ...started, id: "SL-3-20261201T120000Z", items: [{ ...started.items[0], item: "SL-3" }] };
    const [report] = runReportsOf((await readTrusted(room)).records);

    await expect(room.postRunReport(String(FEATURE), started, String(reply?.id))).rejects.toThrow(
      `There is no report of run SL-2-20261201T094100Z to replace on issue #${FEATURE}.`,
    );
    await expect(room.postRunReport(String(FEATURE), RunRecordSchema.parse(other), report?.ref)).rejects.toThrow(
      `There is no report of run SL-3-20261201T120000Z to replace on issue #${FEATURE}.`,
    );
    expect(github.issue(FEATURE).thread.map((comment) => comment.body)[1]).toBe("How long will this take?");
  });
});

describe("verified criteria", () => {
  it("are ticked tasks, next to the ones a person ticked", async () => {
    const { github, room } = await synced();
    await edit(github, SL1, (body) => body.replace("- [ ] **AC-2.**", "- [x] **AC-2.**"));

    await room.markVerified(String(SL1), ["AC-1"]);

    expect(github.issue(SL1).body).toContain(
      "- [x] **AC-1.** Choosing recipes creates a list holding every ingredient once.",
    );
    expect(github.issue(SL1).body).toContain("- [x] **AC-2.** Quantities with the same unit are added.");
    expect(itemRecord(await readTrusted(room), "SL-1").verified).toEqual(["AC-1", "AC-2"]);

    const writes = github.writes;
    await room.markVerified(String(SL1), ["AC-1", "AC-2"]);
    expect(github.writes).toBe(writes);
  });

  it("are refused for a criterion the item doesn't have, and nothing is ticked", async () => {
    const { github, room } = await synced();
    await expect(room.markVerified(String(SL1), ["AC-1", "AC-7"])).rejects.toThrow(
      `Issue #${SL1} has no criterion AC-7.`,
    );
    expect(github.issue(SL1).body).not.toContain("- [x]");
  });
});

describe("discovered work", () => {
  it("says what kind of report it is, in a label and in its text", async () => {
    const { github, room } = setup();
    const problem = await room.fileDiscoveredWork(
      DiscoveredWorkSchema.parse({
        kind: "problem",
        title: "The brief leaves out the spike's question",
        description: "It printed the criteria and not what the spike must answer.",
        filedBy: "olive",
      }),
    );
    const defect = await room.fileDiscoveredWork(
      DiscoveredWorkSchema.parse({
        kind: "defect",
        title: "Cups and millilitres are added together",
        description: "A list built from two recipes shows 3 for 1 cup and 2 ml.",
        defectIn: "SL-1",
        foundIn: "SL-2",
        filedBy: "SL-2-20261201T094100Z",
      }),
    );

    expect(github.issue(Number(problem)).labels).toEqual([LABELS.discovered, LABELS.problem]);
    expect(github.issue(Number(problem)).body).toContain(
      "_A problem with Hum itself. Filed by `olive`. It isn't planned work:",
    );
    expect(github.issue(Number(defect)).labels).toEqual([LABELS.discovered, LABELS.defect]);
    expect(github.issue(Number(defect)).body).toContain(
      "_A defect in SL-1. Found while working on SL-2 and filed by `SL-2-20261201T094100Z`. It isn't planned work:",
    );
    expect(github.labels.map((label) => label.name)).toEqual([LABELS.discovered, LABELS.problem, LABELS.defect]);
    for (const label of github.labels) {
      expect(label.color).toMatch(/^[0-9a-f]{6}$/);
      expect(label.description).toMatch(/^Hum: /);
    }
  });

  it("is an issue of its own, with its title, its description and the hum:discovered label", async () => {
    const { github, room } = setup();
    const ref = await room.fileDiscoveredWork(DiscoveredWorkSchema.parse(discovered));

    const issue = github.issue(Number(ref));
    expect(issue.title).toBe("Clearing an empty list shows an error");
    expect(issue.body).toContain("Found while building SL-2: clearing a list with no ticked items returns a 500.");
    expect(issue.labels).toEqual([LABELS.discovered]);
    expect(issue.parent).toBeUndefined();
    expect(github.labels.map((label) => label.name)).toEqual([LABELS.discovered]);
  });
});

describe("what it refuses", () => {
  it("a ref that isn't one of its issues", async () => {
    const { room } = await synced();
    await expect(room.comment("SL-2", "Hello")).rejects.toThrow("There is no record SL-2 in olive/recipe-box.");
    await expect(room.setStatus("99", { status: "in-review" })).rejects.toThrow(
      "There is no issue #99 in olive/recipe-box.",
    );
  });

  it("a record of the wrong kind, or an issue that isn't a record", async () => {
    const { github, room, plan } = await synced();
    const run = RunRecordSchema.parse({
      id: "r1",
      plan: "shopping-list",
      startedAt: "2026-12-01T09:00:00Z",
      items: [{ item: "SL-1" }],
    });
    const plain = await github.as("colin").createIssue({ title: "The oven timer is wrong", body: "It runs fast." });
    const before = github.writes;

    await expect(room.postRunReport(String(SL1), run)).rejects.toThrow("Issue #2 is a work item, not a feature.");
    await expect(room.setStatus(String(FEATURE), { status: "in-review" })).rejects.toThrow(
      "Issue #1 is a feature, not a work item.",
    );
    await expect(room.postEscalation(String(FEATURE), { id: "e1", question: "Why?" })).rejects.toThrow(
      "Issue #1 is a feature, not a work item.",
    );
    const state = await readTrusted(room);
    await expect(room.updateRecord(String(plain.number), itemRecord(state, "SL-1").content)).rejects.toThrow(
      "Issue #5 isn't one of Hum's records.",
    );
    expect(plan.items).toHaveLength(3);
    expect(github.writes).toBe(before);
  });

  it("a dependency on an issue that doesn't exist, before creating anything", async () => {
    const { github, room } = await synced();
    const { content } = itemRecord(await readTrusted(room), "SL-2");
    const before = github.writes;

    await expect(room.createRecord({ ...content, item: "SL-9", dependsOn: ["99"] })).rejects.toThrow(
      "There is no issue #99 in olive/recipe-box.",
    );
    expect(github.writes).toBe(before);
  });

  it("content that wouldn't read back the way the plan words it", async () => {
    const { github, room, spec, plan } = setup();
    const broken = changeItem(plan, "SL-1", (item) => ({
      ...item,
      criteria: item.criteria.map((c) => ({ ...c, text: `${c.text}\nAnd a second line.` })),
    }));

    // Otherwise every sync would see a difference, put the plan back and comment on it.
    await expect(syncPlan(room, { spec, plan: broken })).rejects.toThrow(
      "Hum can't write SL-1 to GitHub so that it reads back as the plan words it.",
    );
    await expect(
      room.fileDiscoveredWork(DiscoveredWorkSchema.parse({ ...discovered, description: "```\nnever closed" })),
    ).rejects.toThrow('Hum can\'t file "Clearing an empty list shows an error" in GitHub');
    // Only the feature's issue, created before the item was reached.
    expect(github.writes).toBe(1);
  });
});

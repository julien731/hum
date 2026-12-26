// Sync cases beyond the ones every adapter runs in the contract suite.

import { describe, expect, it } from "vitest";
import type { ControlRoom } from "../../src/control-room/contract.js";
import { MemoryRoom } from "../../src/control-room/memory/room.js";
import { syncPlan } from "../../src/control-room/sync.js";
import type { Plan, WorkItem } from "../../src/model/documents.js";
import { readTrusted } from "../../src/trust/trust.js";
import { featureRecord, itemRecord, shoppingList } from "./contract-suite.js";

function setup() {
  const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
  return { tracker, room: tracker.as("olive"), ...shoppingList() };
}

const dependOn = (item: WorkItem, ...ids: string[]): WorkItem => ({
  ...item,
  dependsOn: ids.map((id) => ({ item: id, reason: "Needs it.", line: 1 })),
});

const summary = (changes: Array<{ action: string; id: string }>) =>
  changes.map((change) => `${change.action} ${change.id}`);

/** The room, with the changes sync makes to its records listed in order. */
function recording(room: ControlRoom) {
  const writes: string[] = [];
  const recorded: ControlRoom = {
    ...room,
    updateRecord: (ref, content) => {
      writes.push(`updateRecord ${ref}`);
      return room.updateRecord(ref, content);
    },
    closeRecord: (ref, reason) => {
      writes.push(`closeRecord ${ref} ${reason}`);
      return room.closeRecord(ref, reason);
    },
    reopenRecord: (ref) => {
      writes.push(`reopenRecord ${ref}`);
      return room.reopenRecord(ref);
    },
    comment: (ref, body) => {
      writes.push(`comment ${ref}`);
      return room.comment(ref, body);
    },
  };
  return { writes, recorded };
}

describe("syncPlan", () => {
  describe("refuses a plan it can't sync, before writing anything", () => {
    const { plan } = shoppingList();
    const [first, second, third] = plan.items as [WorkItem, WorkItem, WorkItem];
    const broken: Array<[string, Plan]> = [
      ["a dependency cycle", { ...plan, items: [dependOn(first, "SL-2"), second, third] }],
      ["a dependency on an unknown item", { ...plan, items: [first, dependOn(second, "SL-9"), third] }],
      ["an item ID used twice", { ...plan, items: [first, second, { ...third, id: "SL-1" }] }],
    ];

    it.each(broken)("%s", async (_, bad) => {
      const { tracker, room, spec } = setup();
      await expect(syncPlan(room, { spec, plan: bad })).rejects.toThrow(
        "The plan of shopping-list has errors. Run `hum validate` and fix them before syncing.",
      );
      expect(tracker.writes).toBe(0);
    });

    it("a plan that belongs to another spec", async () => {
      const { tracker, room, spec } = setup();
      await expect(syncPlan(room, { spec, plan: { ...plan, spec: "meal-plan" } })).rejects.toThrow(
        "The plan belongs to meal-plan, not to the spec of shopping-list.",
      );
      expect(tracker.writes).toBe(0);
    });
  });

  describe("an item whose pull request is merged", () => {
    it("has its record closed as completed, once", async () => {
      const { tracker, room, spec, plan } = setup();
      await syncPlan(room, { spec, plan });
      const accepted = new Set(["SL-1"]);

      const { changes } = await syncPlan(room, { spec, plan, accepted });

      expect(changes).toEqual([{ action: "closed", kind: "item", id: "SL-1", what: ["its pull request is merged"] }]);
      const state = await readTrusted(room);
      expect(itemRecord(state, "SL-1").closed).toBe("completed");
      expect(itemRecord(state, "SL-2").closed).toBeUndefined();
      expect(featureRecord(state).closed).toBeUndefined();
      const writes = tracker.writes;
      expect((await syncPlan(room, { spec, plan, accepted })).changes).toEqual([]);
      expect(tracker.writes).toBe(writes);
    });

    it("has its record created closed when the plan was never synced before", async () => {
      const { room, spec, plan } = setup();

      const { changes } = await syncPlan(room, { spec, plan, accepted: new Set(["SL-3"]) });

      expect(summary(changes)).toEqual([
        "created shopping-list",
        "created SL-1",
        "created SL-2",
        "created SL-3",
        "closed SL-3",
      ]);
    });

    it("has a record closed as not planned closed as completed instead, without being reopened", async () => {
      const { room, spec, plan } = setup();
      await syncPlan(room, { spec, plan });
      await room.closeRecord(itemRecord(await readTrusted(room), "SL-1").ref, "not-planned");

      const { changes } = await syncPlan(room, { spec, plan, accepted: new Set(["SL-1"]) });

      expect(summary(changes)).toEqual(["closed SL-1"]);
      const record = itemRecord(await readTrusted(room), "SL-1");
      expect(record.closed).toBe("completed");
      expect(record.comments).toEqual([]);
    });

    it("closes the feature's record after the last item's", async () => {
      const { room, spec, plan } = setup();
      await syncPlan(room, { spec, plan });

      const { changes } = await syncPlan(room, { spec, plan, accepted: new Set(["SL-1", "SL-2", "SL-3"]) });

      expect(summary(changes)).toEqual(["closed SL-1", "closed SL-2", "closed SL-3", "closed shopping-list"]);
      expect(featureRecord(await readTrusted(room)).closed).toBe("completed");
      expect((await syncPlan(room, { spec, plan, accepted: new Set(["SL-1", "SL-2", "SL-3"]) })).changes).toEqual([]);
    });

    it("is listed on a dry run, which closes nothing", async () => {
      const { tracker, room, spec, plan } = setup();
      await syncPlan(room, { spec, plan });
      const writes = tracker.writes;

      const { changes } = await syncPlan(room, { spec, plan, accepted: new Set(["SL-1"]), dryRun: true });

      expect(summary(changes)).toEqual(["closed SL-1"]);
      expect(tracker.writes).toBe(writes);
    });
  });

  it("creates records in dependency order, whatever the plan's order", async () => {
    const { room, spec, plan } = setup();
    const reversed: Plan = { ...plan, items: [...plan.items].reverse() };

    const { changes } = await syncPlan(room, { spec, plan: reversed });

    expect(summary(changes)).toEqual(["created shopping-list", "created SL-3", "created SL-1", "created SL-2"]);
    const state = await readTrusted(room);
    expect(itemRecord(state, "SL-2").content.dependsOn).toEqual([itemRecord(state, "SL-1").ref]);
  });

  it("updates a dependency the plan changed, without a notice", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const changed: Plan = {
      ...plan,
      items: plan.items.map((item) => (item.id === "SL-3" ? dependOn(item, "SL-1", "SL-2") : item)),
    };

    const { changes } = await syncPlan(room, { spec, plan: changed });

    expect(changes).toEqual([{ action: "updated", kind: "item", id: "SL-3", what: ["the dependencies"] }]);
    const state = await readTrusted(room);
    const third = itemRecord(state, "SL-3");
    expect([...third.content.dependsOn].sort()).toEqual([itemRecord(state, "SL-1").ref, itemRecord(state, "SL-2").ref]);
    expect(third.comments).toEqual([]);
  });

  it("doesn't mind the order the control room lists dependencies in", async () => {
    const { tracker, room, spec, plan } = setup();
    const changed: Plan = {
      ...plan,
      items: plan.items.map((item) => (item.id === "SL-3" ? dependOn(item, "SL-1", "SL-2") : item)),
    };
    await syncPlan(room, { spec, plan: changed });
    const third = itemRecord(await readTrusted(room), "SL-3");
    await room.updateRecord(third.ref, { ...third.content, dependsOn: [...third.content.dependsOn].reverse() });
    const before = tracker.writes;

    expect((await syncPlan(room, { spec, plan: changed })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
  });

  it("restores everything changed in the control room, in one notice", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const second = itemRecord(await readTrusted(room), "SL-2");
    await room.updateRecord(second.ref, {
      ...second.content,
      title: "Tick items off, maybe",
      type: "spike",
      criteria: second.content.criteria.slice(0, 1),
      parent: null,
      dependsOn: [],
    });

    const { changes } = await syncPlan(room, { spec, plan });

    expect(changes).toEqual([
      {
        action: "restored",
        kind: "item",
        id: "SL-2",
        what: ["the title", "the type", "the acceptance criteria", "the feature it belongs to", "the dependencies"],
      },
    ]);
    const restored = itemRecord(await readTrusted(room), "SL-2");
    expect(restored.content).toEqual(second.content);
    expect(restored.comments).toEqual([
      {
        kind: "notice",
        by: "olive",
        body:
          "Hum put back what was changed here: the title, the type, the acceptance criteria, the feature it belongs to and the dependencies. " +
          "The plan in git decides an item's title, type, acceptance criteria and dependencies, and whether it's planned at all. " +
          "To change any of it, open a pull request on `hum/specs/shopping-list/plan.md`.",
      },
    ]);
  });

  it("restores the feature's title from the spec", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const parent = featureRecord(await readTrusted(room));
    await room.updateRecord(parent.ref, { ...parent.content, title: "Groceries" });

    const { changes } = await syncPlan(room, { spec, plan });

    expect(changes).toEqual([{ action: "restored", kind: "feature", id: "shopping-list", what: ["the title"] }]);
    const restored = featureRecord(await readTrusted(room));
    expect(restored.content.title).toBe("Shopping list from recipes");
    expect(restored.comments[0]).toMatchObject({
      body: expect.stringContaining("open a pull request on `hum/specs/shopping-list/spec.md`"),
    });
  });

  it("updates the feature when the spec's title changes", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });

    const { changes } = await syncPlan(room, { spec: { ...spec, title: "Shopping lists" }, plan });

    expect(changes).toEqual([{ action: "updated", kind: "feature", id: "shopping-list", what: ["the title"] }]);
    expect(featureRecord(await readTrusted(room)).comments).toEqual([]);
  });

  it("updates without a notice when both the plan and the control room changed", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const first = itemRecord(await readTrusted(room), "SL-1");
    await room.updateRecord(first.ref, { ...first.content, title: "Edited by hand" });
    const changed: Plan = {
      ...plan,
      items: plan.items.map((item) => (item.id === "SL-1" ? { ...item, type: "spike" } : item)),
    };

    const { changes } = await syncPlan(room, { spec, plan: changed });

    expect(changes).toEqual([{ action: "updated", kind: "item", id: "SL-1", what: ["the title", "the type"] }]);
    const after = itemRecord(await readTrusted(room), "SL-1");
    expect(after.content).toMatchObject({ title: "Build a list from recipes", type: "spike" });
    expect(after.comments).toEqual([]);
  });

  it("reopens an item closed as not planned while the plan still has it", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const { ref } = itemRecord(await readTrusted(room), "SL-3");
    await room.closeRecord(ref, "not-planned");

    const { changes } = await syncPlan(room, { spec, plan });

    expect(changes).toEqual([{ action: "restored", kind: "item", id: "SL-3", what: ["closed as not planned"] }]);
    const reopened = itemRecord(await readTrusted(room), "SL-3");
    expect(reopened.closed).toBeUndefined();
    expect(reopened.comments[0]).toMatchObject({
      kind: "notice",
      body: expect.stringMatching(/^Hum reopened this record: SL-3 is still planned\. /),
    });
    const before = tracker.writes;
    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
  });

  it("leaves an accepted item closed", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const { ref } = itemRecord(await readTrusted(room), "SL-1");
    await room.closeRecord(ref, "completed");
    const before = tracker.writes;

    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
    expect(itemRecord(await readTrusted(room), "SL-1").closed).toBe("completed");

    // Dropping it from the plan afterwards doesn't touch it either: it's already closed.
    const shorter: Plan = { ...plan, items: plan.items.filter((item) => item.id === "SL-3") };
    expect(summary((await syncPlan(room, { spec, plan: shorter })).changes)).toEqual(["closed SL-2"]);
    expect(itemRecord(await readTrusted(room), "SL-1").closed).toBe("completed");
  });

  it("reopens the record of an item that comes back into the plan", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const shorter: Plan = { ...plan, items: plan.items.filter((item) => item.id !== "SL-3") };
    await syncPlan(room, { spec, plan: shorter });
    const closed = itemRecord(await readTrusted(room), "SL-3");
    expect(closed.closed).toBe("not-planned");
    expect(closed.comments.at(-1)).toMatchObject({
      kind: "notice",
      body: "Hum closed this record: SL-3 is no longer in the plan. To bring it back, add it to `hum/specs/shopping-list/plan.md` through a pull request.",
    });

    const { changes } = await syncPlan(room, { spec, plan });

    expect(summary(changes)).toEqual(["restored SL-3"]);
    const state = await readTrusted(room);
    expect(state.records).toHaveLength(4);
    expect(itemRecord(state, "SL-3").closed).toBeUndefined();
  });

  it("keeps the oldest record when two stand for the same item, and closes the other", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const first = itemRecord(await readTrusted(room), "SL-1");
    // A trusted person duplicated the record by hand.
    const copy = await tracker.as("colin").createRecord(first.content);

    const { changes } = await syncPlan(room, { spec, plan });

    expect(changes).toEqual([{ action: "closed", kind: "item", id: "SL-1", what: ["a second record"] }]);
    const records = (await readTrusted(room)).records;
    expect(records.find((r) => r.ref === first.ref)?.closed).toBeUndefined();
    expect(records.find((r) => r.ref === copy)).toMatchObject({
      closed: "not-planned",
      comments: [{ kind: "notice", body: "Hum closed this record: another one already stands for SL-1." }],
    });
    const before = tracker.writes;
    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
  });

  it("puts back and reopens a record in one notice, then closes its copies, then the accepted work", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const state = await readTrusted(room);
    const first = itemRecord(state, "SL-1");
    const third = itemRecord(state, "SL-3");
    await room.updateRecord(third.ref, { ...third.content, title: "Edited by hand" });
    await room.closeRecord(third.ref, "not-planned");
    await room.updateRecord(first.ref, { ...first.content, title: "Edited too" });
    const closedCopy = await room.createRecord(first.content);
    await room.closeRecord(closedCopy, "not-planned");
    const openCopy = await room.createRecord(first.content);
    const { writes, recorded } = recording(room);

    const { changes } = await syncPlan(recorded, { spec, plan, accepted: new Set(["SL-1"]) });

    expect(writes).toEqual([
      `updateRecord ${first.ref}`,
      `comment ${first.ref}`,
      `closeRecord ${openCopy} not-planned`,
      `comment ${openCopy}`,
      `closeRecord ${first.ref} completed`,
      `updateRecord ${third.ref}`,
      `reopenRecord ${third.ref}`,
      `comment ${third.ref}`,
    ]);
    expect(changes).toEqual([
      { action: "restored", kind: "item", id: "SL-1", what: ["the title"] },
      { action: "closed", kind: "item", id: "SL-1", what: ["a second record"] },
      { action: "closed", kind: "item", id: "SL-1", what: ["its pull request is merged"] },
      { action: "restored", kind: "item", id: "SL-3", what: ["the title", "closed as not planned"] },
    ]);
    expect(itemRecord(await readTrusted(room), "SL-3").comments).toMatchObject([
      {
        body: expect.stringMatching(
          /^Hum put back what was changed here: the title\. Hum reopened this record: SL-3 is still planned\. The plan in git/,
        ),
      },
    ]);
  });

  it("reopens a record without a notice when the plan changed too", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    await room.closeRecord(itemRecord(await readTrusted(room), "SL-3").ref, "not-planned");
    const changed: Plan = {
      ...plan,
      items: plan.items.map((item) => (item.id === "SL-3" ? { ...item, title: "New" } : item)),
    };

    const { changes } = await syncPlan(room, { spec, plan: changed });

    expect(changes).toEqual([
      { action: "updated", kind: "item", id: "SL-3", what: ["the title", "closed as not planned"] },
    ]);
    const after = itemRecord(await readTrusted(room), "SL-3");
    expect(after.closed).toBeUndefined();
    expect(after.comments).toEqual([]);
  });

  it("puts back the content of a completed record, and leaves it closed", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const first = itemRecord(await readTrusted(room), "SL-1");
    await room.updateRecord(first.ref, { ...first.content, title: "Edited by hand" });
    await room.closeRecord(first.ref, "completed");

    const { changes } = await syncPlan(room, { spec, plan, accepted: new Set(["SL-1"]) });

    expect(changes).toEqual([{ action: "restored", kind: "item", id: "SL-1", what: ["the title"] }]);
    expect(itemRecord(await readTrusted(room), "SL-1")).toMatchObject({
      closed: "completed",
      content: { title: "Build a list from recipes" },
    });
  });

  it("updates a record whose only difference is the plan it was last synced with", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const first = itemRecord(await readTrusted(room), "SL-1");
    await room.updateRecord(first.ref, { ...first.content, synced: "older" });

    expect((await syncPlan(room, { spec, plan })).changes).toEqual([
      { action: "updated", kind: "item", id: "SL-1", what: [] },
    ]);
    const before = tracker.writes;
    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
  });

  it("restores the feature's key, named before its title", async () => {
    const { room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const parent = featureRecord(await readTrusted(room));
    await room.updateRecord(parent.ref, { ...parent.content, key: "XX", title: "Groceries" });

    expect((await syncPlan(room, { spec, plan })).changes).toEqual([
      { action: "restored", kind: "feature", id: "shopping-list", what: ["the key", "the title"] },
    ]);
    expect(featureRecord(await readTrusted(room)).content).toEqual(parent.content);
  });

  it("leaves the feature open when its plan has no item", async () => {
    const { room, spec, plan } = setup();

    const { changes } = await syncPlan(room, { spec, plan: { ...plan, items: [] } });

    expect(summary(changes)).toEqual(["created shopping-list"]);
    expect(featureRecord(await readTrusted(room)).closed).toBeUndefined();
  });

  it("keeps labels, statuses and comments through an update", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const { ref } = itemRecord(await readTrusted(room), "SL-1");
    await room.setStatus(ref, { status: "blocked", reason: "Waiting for a design." });
    tracker.label("olive", ref, "priority:high");
    tracker.reply("colin", ref, "The design is coming on Monday.");
    const changed: Plan = {
      ...plan,
      items: plan.items.map((item) => (item.id === "SL-1" ? { ...item, title: "New" } : item)),
    };

    await syncPlan(room, { spec, plan: changed });

    const after = itemRecord(await readTrusted(room), "SL-1");
    expect(after.content.title).toBe("New");
    expect(after.labels).toEqual([
      { name: "hum:blocked", by: "olive", note: "Waiting for a design." },
      { name: "priority:high", by: "olive" },
    ]);
    expect(after.comments).toEqual([{ kind: "reply", by: "colin", body: "The design is coming on Monday." }]);
  });

  it("leaves other features alone", async () => {
    const { tracker, room, spec, plan } = setup();
    const other = await room.createRecord({
      kind: "feature",
      feature: "meal-plan",
      key: "MP",
      title: "Meal plan",
      synced: "x",
    });
    const otherItem = await room.createRecord({
      kind: "item",
      feature: "meal-plan",
      item: "MP-1",
      title: "Plan a week",
      type: "build",
      criteria: [],
      parent: other,
      dependsOn: [],
      synced: "y",
    });
    await syncPlan(room, { spec, plan });
    const before = tracker.writes;

    expect((await syncPlan(room, { spec, plan })).changes).toEqual([]);
    expect(tracker.writes).toBe(before);
    const records = (await readTrusted(room)).records;
    expect(records.find((r) => r.ref === otherItem)?.closed).toBeUndefined();
    expect(records).toHaveLength(6);
  });

  it("only takes records from people the project trusts", async () => {
    const { tracker, spec, plan } = setup();
    // Hum ran as an account with no write access of its own, which the project lists in its config.
    await syncPlan(tracker.as("hum-bot"), { spec, plan, trustedPeople: ["hum-bot"] });
    const before = tracker.writes;

    const listed = await syncPlan(tracker.as("olive"), { spec, plan, trustedPeople: ["Hum-Bot"] });
    expect(listed.changes).toEqual([]);
    expect(listed.ignored).toEqual({ records: 0, labels: 0, comments: 0 });
    expect(tracker.writes).toBe(before);

    // Without the listing, Hum refuses to run as the bot: it would create everything again each time.
    await expect(syncPlan(tracker.as("hum-bot"), { spec, plan })).rejects.toThrow(
      "Hum is acting as hum-bot, which this project doesn't trust, so it couldn't rely on its own records. " +
        "Give that account write access, or list it under `trust.allow` in hum/config.yaml.",
    );
    await expect(syncPlan(tracker.as("hum-bot"), { spec, plan, dryRun: true })).rejects.toThrow("doesn't trust");
    expect(tracker.writes).toBe(before);

    // And to anyone else, the bot's records are an outsider's: sync says so and starts over.
    const unlisted = await syncPlan(tracker.as("olive"), { spec, plan, dryRun: true });
    expect(unlisted.ignored.records).toBe(4);
    expect(unlisted.changes).toHaveLength(4);
    expect(tracker.writes).toBe(before);
  });

  it("lists every kind of change on a dry run without making any", async () => {
    const { tracker, room, spec, plan } = setup();
    await syncPlan(room, { spec, plan });
    const second = itemRecord(await readTrusted(room), "SL-2");
    await room.updateRecord(second.ref, { ...second.content, dependsOn: [] });
    const changed: Plan = {
      ...plan,
      items: [
        ...plan.items
          .filter((item) => item.id !== "SL-3")
          .map((item) => (item.id === "SL-1" ? { ...item, title: "New" } : item)),
        { ...(plan.items[2] as WorkItem), id: "SL-4", title: "Share a list" },
      ],
    };
    const before = tracker.writes;
    const stateBefore = await room.readState();

    const { changes } = await syncPlan(room, { spec, plan: changed, dryRun: true });

    expect(summary(changes)).toEqual(["updated SL-1", "restored SL-2", "created SL-4", "closed SL-3"]);
    expect(tracker.writes).toBe(before);
    expect(await room.readState()).toEqual(stateBefore);
  });
});

import { describe, expect, it } from "vitest";
import type { FeatureContent, ItemContent } from "../../src/control-room/contract.js";
import { MemoryRoom } from "../../src/control-room/memory/room.js";
import { controlRoomContract } from "./contract-suite.js";

controlRoomContract("the in-memory control room", () => {
  const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
  return {
    room: tracker.as("olive"),
    writes: () => tracker.writes,
    trusted: {
      name: "colin",
      reply: async (ref, body) => tracker.reply("colin", ref, body),
      label: async (ref, name) => tracker.label("colin", ref, name),
    },
    outsider: {
      name: "mallory",
      room: tracker.as("mallory"),
      reply: async (ref, body) => tracker.reply("mallory", ref, body),
      label: async (ref, name) => tracker.label("mallory", ref, name),
    },
  };
});

describe("the in-memory control room", () => {
  const feature: FeatureContent = { kind: "feature", feature: "shopping-list", key: "SL", title: "A", synced: "a" };
  const item = (parent: string): ItemContent => ({
    kind: "item",
    feature: "shopping-list",
    item: "SL-1",
    title: "Build a list",
    type: "build",
    criteria: [],
    parent,
    dependsOn: [],
    synced: "b",
  });

  it("counts every write, and no read", async () => {
    const tracker = new MemoryRoom({ owner: "olive" });
    const room = tracker.as("olive");
    const parent = await room.createRecord(feature);
    const ref = await room.createRecord(item(parent));
    expect(tracker.writes).toBe(2);

    await room.updateRecord(ref, { ...item(parent), title: "Other" });
    await room.closeRecord(ref, "not-planned");
    await room.reopenRecord(ref);
    await room.comment(ref, "A notice.");
    await room.setStatus(ref, { status: "in-progress" });
    await room.postEscalation(ref, { id: "e1", question: "Which unit?" });
    tracker.reply("olive", ref, "Grams.");
    tracker.label("olive", ref, "priority:high");
    expect(tracker.writes).toBe(10);

    await room.readState();
    await room.canWrite("olive");
    expect(tracker.writes).toBe(10);
  });

  it("hands out copies, so nothing changes without a write", async () => {
    const tracker = new MemoryRoom({ owner: "olive" });
    const room = tracker.as("olive");
    const content = { ...feature };
    await room.createRecord(content);
    content.title = "Changed after the write";

    const first = await room.readState();
    const record = first.records[0];
    if (record) record.labels.push({ name: "hum:blocked", by: "olive" });

    const second = await room.readState();
    expect(second.records[0]?.content).toEqual(feature);
    expect(second.records[0]?.labels).toEqual([]);
  });

  it("lets only people with write access change someone else's record", async () => {
    const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
    const parent = await tracker.as("olive").createRecord(feature);
    const mallory = tracker.as("mallory");

    await expect(mallory.updateRecord(parent, { ...feature, title: "Mine now" })).rejects.toThrow(
      "mallory can't change record 1: it belongs to olive.",
    );
    await expect(mallory.closeRecord(parent, "not-planned")).rejects.toThrow("can't change record");
    await expect(mallory.reopenRecord(parent)).rejects.toThrow("can't change record");
    await tracker.as("colin").updateRecord(parent, { ...feature, title: "Renamed" });
    // Anyone can open a record of their own and change it.
    const theirs = await mallory.createRecord(feature);
    await mallory.updateRecord(theirs, { ...feature, title: "Theirs" });

    const { records } = await mallory.readState();
    expect(records.map((r) => [r.createdBy, r.content.kind === "feature" && r.content.title])).toEqual([
      ["olive", "Renamed"],
      ["mallory", "Theirs"],
    ]);
  });

  it("lets only people with write access set or clear the status of someone else's item", async () => {
    const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
    const olive = tracker.as("olive");
    const ref = await olive.createRecord(item(await olive.createRecord(feature)));
    await olive.setStatus(ref, { status: "blocked", reason: "No design yet." });
    const mallory = tracker.as("mallory");
    const writes = tracker.writes;

    await expect(mallory.setStatus(ref, undefined)).rejects.toThrow(
      "mallory can't change record 2: it belongs to olive.",
    );
    await expect(mallory.setStatus(ref, { status: "in-progress" })).rejects.toThrow("can't change record");
    expect(tracker.writes).toBe(writes);
    expect((await olive.readState()).records[1]?.labels).toEqual([
      { name: "hum:blocked", by: "olive", note: "No design yet." },
    ]);

    await tracker.as("colin").setStatus(ref, { status: "in-review" });
    expect((await olive.readState()).records[1]?.labels).toEqual([{ name: "hum:in-review", by: "colin" }]);
  });

  it("hands a label over only to someone who may change the record", async () => {
    const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
    const olive = tracker.as("olive");
    const ref = await olive.createRecord(item(await olive.createRecord(feature)));
    const labels = async () => (await olive.readState()).records[1]?.labels;

    tracker.label("mallory", ref, "hum:needs-you");
    tracker.label("mallory", ref, "priority:high");
    await olive.postEscalation(ref, { id: "e1", question: "Which unit?" });
    expect(await labels()).toEqual([
      { name: "hum:needs-you", by: "olive" },
      { name: "priority:high", by: "mallory" },
    ]);

    tracker.label("mallory", ref, "hum:needs-you");
    await tracker.as("mallory").postEscalation(ref, { id: "e2", question: "Mine?" });
    tracker.label("colin", ref, "priority:high");
    expect(await labels()).toEqual([
      { name: "hum:needs-you", by: "olive" },
      { name: "priority:high", by: "colin" },
    ]);
  });

  it("gives write access when granted, whatever the case of the name", async () => {
    const tracker = new MemoryRoom({ owner: "Olive" });
    expect(tracker.canWrite("olive")).toBe(true);
    expect(tracker.canWrite("mallory")).toBe(false);
    tracker.grant("Mallory");
    expect(tracker.canWrite("mallory")).toBe(true);
  });

  it("refuses a record it doesn't have, or one of the wrong kind", async () => {
    const tracker = new MemoryRoom({ owner: "olive" });
    const room = tracker.as("olive");
    const parent = await room.createRecord(feature);

    await expect(room.comment("99", "Hello")).rejects.toThrow("There is no record 99 in the control room.");
    await expect(room.createRecord(item("99"))).rejects.toThrow("There is no record 99");
    await expect(room.createRecord({ ...item(parent), dependsOn: [parent] })).rejects.toThrow(
      "Record 1 is a feature, not a item.",
    );
    await expect(room.setStatus(parent, { status: "in-review" })).rejects.toThrow("is a feature, not a item");
    await expect(room.updateRecord(parent, item(parent))).rejects.toThrow("is a feature, not a item");
    expect(tracker.writes).toBe(1);
  });
});

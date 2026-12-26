import { describe, expect, it } from "vitest";
import { LABELS, type Ref } from "../../src/control-room/contract.js";
import { MemoryRoom } from "../../src/control-room/memory/room.js";
import { syncPlan } from "../../src/control-room/sync.js";
import type { SharedFileRule, Spec, WorkItem } from "../../src/model/documents.js";
import { ITEM_STATES } from "../../src/model/lifecycle.js";
import { RunRecordSchema } from "../../src/model/records.js";
import { type Feature, type ItemPullRequest, type Schedule, schedule } from "../../src/scheduler/schedule.js";
import { readTrusted } from "../../src/trust/trust.js";

interface ItemOptions {
  after?: string[];
  areas?: string[];
  paths?: string[];
}

const item = (id: string, options: ItemOptions = {}): WorkItem => ({
  id,
  title: `Item ${id}`,
  type: "build",
  dependsOn: (options.after ?? []).map((dependency) => ({ item: dependency, reason: "Needs it.", line: 1 })),
  footprint: { areas: options.areas ?? [`area-${id.toLowerCase()}`], paths: options.paths ?? [] },
  criteria: [{ id: "AC-1", title: "", text: "It works.", line: 1 }],
  tests: ["Unit."],
  line: 1,
});

function feature(name: string, key: string, items: WorkItem[], sharedFiles: SharedFileRule[] = []): Feature {
  const spec: Spec = {
    file: "spec.md",
    id: name,
    key,
    title: name,
    status: "approved",
    rules: [],
    criteria: [],
    questions: [],
  };
  return {
    feature: name,
    spec,
    plan: { file: "plan.md", spec: name, status: "approved", statusLine: 2, sharedFiles, decisions: [], items },
  };
}

const rule = (path: string, kind: SharedFileRule["rule"]): SharedFileRule => ({ path, rule: kind, reason: "Because." });

/** The features synced to a control room olive owns, with the pull requests a test gives their items. */
async function world(...features: Feature[]) {
  const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
  const room = tracker.as("olive");
  for (const { spec, plan } of features) await syncPlan(room, { spec, plan });
  const pullRequests = new Map<string, ItemPullRequest>();
  let number = 0;
  const pull = (id: string, state: ItemPullRequest["state"], files: string[] = []) => {
    pullRequests.set(id, { number: ++number, state, files });
  };
  const next = async (): Promise<Schedule> => schedule({ features, state: await readTrusted(room), pullRequests });
  const record = async (id: string): Promise<Ref> => {
    const { records } = await readTrusted(room);
    const found = records.find((r) =>
      r.content.kind === "item" ? r.content.item === id : r.content.kind === "feature" && r.content.feature === id,
    );
    if (!found) throw new Error(`There is no record for ${id}.`);
    return found.ref;
  };
  return { tracker, room, pull, next, record };
}

const ids = (items: ReadonlyArray<{ id: string }>) => items.map((each) => each.id);
const states = (answer: Schedule) => Object.fromEntries(answer.items.map((each) => [each.id, each.state]));
const reasons = (answer: Schedule, id: string) => answer.blocked.find((each) => each.id === id)?.reasons;

const diamond = () =>
  feature("diamond", "D", [
    item("D-1"),
    item("D-2", { after: ["D-1"] }),
    item("D-3", { after: ["D-1"] }),
    item("D-4", { after: ["D-2", "D-3"] }),
  ]);

describe("the scheduler", () => {
  describe("on a diamond of dependencies", () => {
    it("starts with the item everything depends on", async () => {
      const { next } = await world(diamond());
      const answer = await next();

      expect(answer.ready).toMatchObject([{ id: "D-1", unblocks: 3, areas: ["area-d-1"] }]);
      expect(ids(answer.together)).toEqual(["D-1"]);
      expect(reasons(answer, "D-2")).toEqual([{ kind: "dependency", items: ["D-1"] }]);
      expect(reasons(answer, "D-4")).toEqual([{ kind: "dependency", items: ["D-2", "D-3"] }]);
    });

    it("frees both sides once the first is merged, and the last only once both are", async () => {
      const { pull, next } = await world(diamond());
      pull("D-1", "merged");
      let answer = await next();
      expect(ids(answer.ready)).toEqual(["D-2", "D-3"]);
      expect(ids(answer.together)).toEqual(["D-2", "D-3"]);
      expect(answer.ready.map((each) => each.unblocks)).toEqual([1, 1]);

      pull("D-2", "merged");
      answer = await next();
      expect(ids(answer.ready)).toEqual(["D-3"]);
      expect(reasons(answer, "D-4")).toEqual([{ kind: "dependency", items: ["D-3"] }]);

      pull("D-3", "merged");
      answer = await next();
      expect(ids(answer.ready)).toEqual(["D-4"]);
      expect(answer.blocked).toEqual([]);
    });

    it("doesn't count a dependency whose pull request is only open, or was closed", async () => {
      const { pull, next } = await world(diamond());
      pull("D-1", "ready");
      expect(ids((await next()).ready)).toEqual([]);
      pull("D-1", "closed");
      expect(ids((await next()).ready)).toEqual(["D-1"]);
    });
  });

  describe("ranking", () => {
    it("puts first what unblocks the most, then follows the plans' order", async () => {
      const plan = feature("rank", "R", [
        item("R-1"),
        item("R-2"),
        item("R-3"),
        item("R-4", { after: ["R-3"] }),
        item("R-5", { after: ["R-4"] }),
        item("R-6", { after: ["R-2"] }),
      ]);
      const { next } = await world(plan, feature("alpha", "A", [item("A-1")]));
      const answer = await next();

      expect(answer.ready.map((each) => [each.id, each.unblocks])).toEqual([
        ["R-3", 2],
        ["R-2", 1],
        ["A-1", 0],
        ["R-1", 0],
      ]);
    });

    it("doesn't count an item that is already accepted among those unblocked", async () => {
      const plan = feature("rank", "R", [
        item("R-1"),
        item("R-2", { after: ["R-1"] }),
        item("R-3", { after: ["R-1"] }),
      ]);
      const { pull, next } = await world(plan);
      pull("R-2", "merged");

      expect((await next()).ready).toMatchObject([{ id: "R-1", unblocks: 1 }]);
    });
  });

  describe("what is safe to run together", () => {
    it("keeps apart two features' items that collide on a path", async () => {
      const lists = feature("lists", "L", [item("L-1", { paths: ["src/lists/"] })]);
      const units = feature("units", "U", [
        item("U-1", { paths: ["src/lists/units.ts"] }),
        item("U-2", { paths: ["docs/"] }),
      ]);
      const answer = await (await world(lists, units)).next();

      expect(ids(answer.ready)).toEqual(["L-1", "U-1", "U-2"]);
      expect(ids(answer.together)).toEqual(["L-1", "U-2"]);
    });

    it("keeps apart two features' items that collide on an area", async () => {
      const lists = feature("lists", "L", [item("L-1", { areas: ["lists"] })]);
      const units = feature("units", "U", [item("U-1", { areas: ["lists", "units"], paths: ["src/units/"] })]);
      const answer = await (await world(lists, units)).next();

      expect(ids(answer.together)).toEqual(["L-1"]);
    });

    it("lets two items share a file under an add-only rule, and says so", async () => {
      const plan = feature(
        "lists",
        "L",
        [
          item("L-1", { paths: ["src/i18n/en.json", "src/a/"] }),
          item("L-2", { paths: ["src/i18n/en.json", "src/b/"] }),
        ],
        [rule("src/i18n/en.json", "add-only")],
      );
      const answer = await (await world(plan)).next();

      expect(answer.together).toMatchObject([
        { id: "L-1", shares: [] },
        { id: "L-2", shares: [{ with: "L-1", paths: ["src/i18n/en.json"] }] },
      ]);
    });

    it("keeps apart two items that touch a file under a serial rule", async () => {
      const plan = feature(
        "lists",
        "L",
        [item("L-1", { paths: ["db/migrations/"] }), item("L-2", { paths: ["db/migrations/"] })],
        [rule("db/migrations/", "serial")],
      );
      const answer = await (await world(plan)).next();

      expect(ids(answer.together)).toEqual(["L-1"]);
    });

    it("fills the group in rank order, without looking for the largest one", async () => {
      const plan = feature("lists", "L", [
        item("L-1", { paths: ["src/a/", "src/b/"] }),
        item("L-2", { paths: ["src/a/"] }),
        item("L-3", { paths: ["src/b/"] }),
      ]);
      const answer = await (await world(plan)).next();

      expect(ids(answer.together)).toEqual(["L-1"]);
    });
  });

  describe("work that has started", () => {
    const plan = () =>
      feature("lists", "L", [
        item("L-1", { paths: ["src/a/"] }),
        item("L-2", { paths: ["src/a/list.ts"] }),
        item("L-3", { paths: ["src/b/"] }),
      ]);

    it("blocks a ready item that would change the same path", async () => {
      const { pull, next } = await world(plan());
      pull("L-1", "draft");
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-3"]);
      expect(reasons(answer, "L-2")).toEqual([
        { kind: "collision", with: "L-1", state: "running", on: [{ kind: "path", name: "src/a/list.ts" }] },
      ]);
    });

    it("is compared by the files its open pull request changes, not by the paths the plan predicted", async () => {
      const { pull, next } = await world(plan());
      pull("L-1", "ready", ["src/b/units.ts", "README.md"]);
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-2"]);
      expect(reasons(answer, "L-3")).toEqual([
        { kind: "collision", with: "L-1", state: "in-review", on: [{ kind: "path", name: "src/b/units.ts" }] },
      ]);
    });

    it("blocks on an area when the ready item lists no path", async () => {
      const lists = feature("lists", "L", [
        item("L-1", { areas: ["lists"], paths: ["src/a/"] }),
        item("L-2", { areas: ["lists"] }),
      ]);
      const { pull, next } = await world(lists);
      pull("L-1", "draft", ["src/a/list.ts"]);

      expect(reasons(await next(), "L-2")).toEqual([
        { kind: "collision", with: "L-1", state: "running", on: [{ kind: "area", name: "lists" }] },
      ]);
    });

    it("gives a held item its hold first, then each collision in the plans' order", async () => {
      const lists = feature("lists", "L", [
        item("L-1", { paths: ["src/a/", "src/b/"] }),
        item("L-2", { paths: ["src/b/"] }),
        item("L-3", { paths: ["src/a/"] }),
      ]);
      const { tracker, pull, next, record } = await world(lists);
      pull("L-3", "draft");
      pull("L-2", "ready");
      tracker.label("colin", await record("L-1"), LABELS.hold);

      expect(reasons(await next(), "L-1")).toEqual([
        { kind: "hold", by: "colin", on: "item" },
        { kind: "collision", with: "L-2", state: "in-review", on: [{ kind: "path", name: "src/b" }] },
        { kind: "collision", with: "L-3", state: "running", on: [{ kind: "path", name: "src/a" }] },
      ]);
    });

    it("holds the files of an open pull request while the item is blocked", async () => {
      const { room, pull, next, record } = await world(plan());
      pull("L-1", "draft");
      await room.setStatus(await record("L-1"), { status: "blocked", reason: "Needs a key." });

      expect(reasons(await next(), "L-2")).toMatchObject([{ kind: "collision", with: "L-1", state: "blocked" }]);
    });

    it("no longer holds anything once it is merged", async () => {
      const { pull, next } = await world(plan());
      pull("L-1", "merged");

      expect(ids((await next()).ready)).toEqual(["L-2", "L-3"]);
    });
  });

  describe("holds", () => {
    it("keeps an item out of ready, and names who held it", async () => {
      const { tracker, next, record } = await world(diamond());
      tracker.label("colin", await record("D-1"), LABELS.hold);
      const answer = await next();

      expect(answer.ready).toEqual([]);
      expect(answer.together).toEqual([]);
      expect(reasons(answer, "D-1")).toEqual([{ kind: "hold", by: "colin", on: "item" }]);
    });

    it("keeps every item of a held feature out of ready, and leaves other features alone", async () => {
      const { tracker, pull, next, record } = await world(diamond(), feature("other", "O", [item("O-1")]));
      pull("D-1", "merged");
      tracker.label("olive", await record("diamond"), LABELS.hold);
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["O-1"]);
      expect(reasons(answer, "D-2")).toEqual([{ kind: "hold", by: "olive", on: "feature" }]);
      expect(reasons(answer, "D-4")).toEqual([
        { kind: "dependency", items: ["D-2", "D-3"] },
        { kind: "hold", by: "olive", on: "feature" },
      ]);
    });

    it("names the item's own hold when its feature is held too", async () => {
      const { tracker, next, record } = await world(diamond());
      tracker.label("olive", await record("diamond"), LABELS.hold);
      tracker.label("colin", await record("D-1"), LABELS.hold);

      expect(reasons(await next(), "D-1")).toEqual([{ kind: "hold", by: "colin", on: "item" }]);
    });

    it("lists a hold after the block of an item that hasn't started", async () => {
      const { tracker, pull, next, record } = await world(diamond());
      tracker.label("colin", await record("D-1"), LABELS.blocked);
      tracker.label("colin", await record("D-1"), LABELS.hold);
      const both = [
        { kind: "blocked", by: "colin" },
        { kind: "hold", by: "colin", on: "item" },
      ];

      expect(reasons(await next(), "D-1")).toEqual(both);
      pull("D-1", "closed");
      expect(reasons(await next(), "D-1")).toEqual(both);
    });

    it("lists the hold of a feature after the block of an item that hasn't started", async () => {
      const { tracker, next, record } = await world(diamond());
      tracker.label("colin", await record("D-1"), LABELS.blocked);
      tracker.label("olive", await record("diamond"), LABELS.hold);

      expect(reasons(await next(), "D-1")).toEqual([
        { kind: "blocked", by: "colin" },
        { kind: "hold", by: "olive", on: "feature" },
      ]);
    });

    it.each(["draft", "ready"] as const)(
      "lists only the block of a held item whose pull request is open (%s)",
      async (state) => {
        const { tracker, pull, next, record } = await world(diamond());
        pull("D-1", state);
        tracker.label("colin", await record("D-1"), LABELS.blocked);
        tracker.label("colin", await record("D-1"), LABELS.hold);

        expect(reasons(await next(), "D-1")).toEqual([{ kind: "blocked", by: "colin" }]);
      },
    );

    it("lists only the block of a held item that a run is building", async () => {
      const { tracker, room, next, record } = await world(diamond());
      await room.postRunReport(
        await record("diamond"),
        RunRecordSchema.parse({
          id: "run-1",
          plan: "diamond",
          startedAt: "2026-01-05T09:00:00Z",
          items: [{ item: "D-1", startedAt: "2026-01-05T09:00:00Z" }],
        }),
      );
      tracker.label("colin", await record("D-1"), LABELS.blocked);
      tracker.label("colin", await record("D-1"), LABELS.hold);

      expect(reasons(await next(), "D-1")).toEqual([{ kind: "blocked", by: "colin" }]);
    });

    it("leaves work that has already started where it stands", async () => {
      const { tracker, pull, next, record } = await world(diamond());
      pull("D-1", "draft");
      tracker.label("olive", await record("D-1"), LABELS.hold);

      expect(states(await next())["D-1"]).toBe("running");
    });
  });

  describe("a run that stopped to ask a person", () => {
    const plan = () =>
      feature("lists", "L", [
        item("L-1", { paths: ["src/a/"] }),
        item("L-2", { paths: ["src/a/list.ts"] }),
        item("L-3", { paths: ["src/b/"] }),
      ]);

    /** L-1's run, stopped, with the block it records on L-1 unless a person removed it. */
    async function stopped(options: { block?: boolean; run?: object } = {}) {
      const made = await world(plan());
      const ref = await made.record("L-1");
      await made.room.postRunReport(
        await made.record("lists"),
        RunRecordSchema.parse({
          id: "run-1",
          plan: "lists",
          startedAt: "2026-01-05T09:00:00Z",
          items: [{ item: "L-1", startedAt: "2026-01-05T09:00:00Z", outcome: "blocked", blockedReason: "Which unit?" }],
          ...options.run,
        }),
      );
      if (options.block ?? true) await made.room.setStatus(ref, { status: "blocked", reason: "Which unit?" });
      return { ...made, hold: () => made.tracker.label("colin", ref, LABELS.hold) };
    }

    it("keeps holding the item's files", async () => {
      const { next } = await stopped();
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-3"]);
      expect(reasons(answer, "L-2")).toEqual([
        { kind: "collision", with: "L-1", state: "blocked", on: [{ kind: "path", name: "src/a/list.ts" }] },
      ]);
    });

    it("isn't stopped by a hold: only the item's block is listed", async () => {
      const { next, hold } = await stopped();
      hold();

      expect(reasons(await next(), "L-1")).toEqual([{ kind: "blocked", by: "olive", reason: "Which unit?" }]);
    });

    it("can go on once a person removes the block, held or not, and still holds the item's files", async () => {
      const { next, hold } = await stopped({ block: false });
      hold();
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-1", "L-3"]);
      expect(ids(answer.together)).toEqual(["L-1", "L-3"]);
      expect(reasons(answer, "L-2")).toMatchObject([{ kind: "collision", with: "L-1", state: "ready" }]);
    });

    it("counts for nothing once the run has ended", async () => {
      const { next, hold } = await stopped({ run: { endedAt: "2026-01-05T10:00:00Z" } });
      hold();
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-2", "L-3"]);
      expect(reasons(answer, "L-1")).toMatchObject([{ kind: "blocked" }, { kind: "hold" }]);
    });

    it("isn't assumed of an item that is only blocked, which holds no files", async () => {
      const { room, tracker, next, record } = await world(plan());
      await room.setStatus(await record("L-1"), { status: "blocked", reason: "Needs a key." });
      tracker.label("colin", await record("L-1"), LABELS.hold);
      const answer = await next();

      expect(ids(answer.ready)).toEqual(["L-2", "L-3"]);
      expect(reasons(answer, "L-1")).toMatchObject([{ kind: "blocked" }, { kind: "hold" }]);
    });
  });

  describe("states", () => {
    it("works every state out from the pull requests and the control room", async () => {
      const plan = feature("lists", "L", [
        item("L-1"),
        item("L-2"),
        item("L-3"),
        item("L-4"),
        item("L-5"),
        item("L-6"),
        item("L-7", { after: ["L-2"] }),
      ]);
      const { room, pull, next, record } = await world(plan);
      pull("L-1", "merged");
      pull("L-2", "ready");
      pull("L-3", "draft");
      await room.postRunReport(
        await record("lists"),
        RunRecordSchema.parse({
          id: "run-1",
          plan: "lists",
          startedAt: "2026-01-05T09:00:00Z",
          items: [{ item: "L-4", startedAt: "2026-01-05T09:00:00Z" }],
        }),
      );
      await room.setStatus(await record("L-5"), { status: "blocked", reason: "Needs a key." });
      const answer = await next();

      expect(states(answer)).toEqual({
        "L-1": "accepted",
        "L-2": "in-review",
        "L-3": "running",
        "L-4": "running",
        "L-5": "blocked",
        "L-6": "ready",
        "L-7": "approved",
      });
      // Draft is the one state `next` never sees: only approved plans reach it.
      expect(new Set(Object.values(states(answer)))).toEqual(new Set(ITEM_STATES.filter((state) => state !== "draft")));
      expect(reasons(answer, "L-5")).toEqual([{ kind: "blocked", by: "olive", reason: "Needs a key." }]);
      expect(answer.items.find((each) => each.id === "L-2")).toMatchObject({ pullRequest: 2 });
    });

    it("shows a block a person set by hand, with no reason", async () => {
      const { tracker, next, record } = await world(diamond());
      tracker.label("colin", await record("D-1"), LABELS.blocked);

      expect(reasons(await next(), "D-1")).toEqual([{ kind: "blocked", by: "colin" }]);
    });

    it("keeps an item blocked with an empty reason out of ready", async () => {
      const { room, next, record } = await world(diamond());
      await room.setStatus(await record("D-1"), { status: "blocked", reason: "" });
      const answer = await next();

      expect(answer.ready).toEqual([]);
      expect(states(answer)["D-1"]).toBe("blocked");
      expect(reasons(answer, "D-1")).toEqual([{ kind: "blocked", by: "olive", reason: "" }]);
    });

    it("works without a record, for a plan that isn't synced yet", async () => {
      const tracker = new MemoryRoom({ owner: "olive" });
      const answer = schedule({
        features: [diamond()],
        state: await readTrusted(tracker.as("olive")),
        pullRequests: new Map(),
      });

      expect(ids(answer.ready)).toEqual(["D-1"]);
      expect(answer.ready[0]?.record).toBeUndefined();
    });
  });

  describe("what waits on a person", () => {
    it("ranks pull requests and questions by how much each unblocks", async () => {
      const plan = feature("lists", "L", [
        item("L-1"),
        item("L-2"),
        item("L-3", { after: ["L-2"] }),
        item("L-4", { after: ["L-3"] }),
        item("L-5"),
      ]);
      plan.spec.questions = [
        { id: "OQ-1", title: "Is a list shared?", text: "Answered: no.", line: 1, answered: true },
        { id: "OQ-2", title: "Do we convert units?", text: "", line: 2, answered: false },
      ];
      const { room, pull, next, record } = await world(plan);
      pull("L-1", "ready");
      pull("L-2", "ready");
      pull("L-5", "draft");
      await room.postEscalation(await record("L-5"), { id: "e1", question: "Which unit?" });

      expect((await next()).waiting).toEqual([
        { kind: "pull-request", feature: "lists", item: "L-2", title: "Item L-2", number: 2, unblocks: 2 },
        {
          kind: "question",
          feature: "lists",
          item: "L-5",
          title: "Item L-5",
          question: "Which unit?",
          unblocks: 1,
          record: await record("L-5"),
        },
        { kind: "pull-request", feature: "lists", item: "L-1", title: "Item L-1", number: 1, unblocks: 0 },
        { kind: "open-question", feature: "lists", id: "OQ-2", question: "Do we convert units?", unblocks: 0 },
      ]);
    });

    it("puts pull requests before questions that unblock as much", async () => {
      const plan = feature("lists", "L", [item("L-1"), item("L-2"), item("L-3", { after: ["L-2"] })]);
      const { room, pull, next, record } = await world(plan);
      await room.postEscalation(await record("L-1"), { id: "e1", question: "Which unit?" });
      pull("L-2", "ready");

      expect((await next()).waiting).toMatchObject([
        { kind: "pull-request", item: "L-2", unblocks: 1 },
        { kind: "question", item: "L-1", unblocks: 1 },
      ]);
    });

    it("shows the text of an open question that has no title", async () => {
      const plan = diamond();
      plan.spec.questions = [{ id: "OQ-1", title: "", text: "Do we convert units?", line: 1, answered: false }];
      const { next } = await world(plan);

      expect((await next()).waiting).toMatchObject([{ id: "OQ-1", question: "Do we convert units?" }]);
    });

    it("drops a question once it is closed, or once its item is accepted", async () => {
      const { room, pull, next, record } = await world(diamond(), feature("other", "O", [item("O-1")]));
      const ref = await record("D-1");
      await room.postEscalation(ref, { id: "e1", question: "Which unit?" });
      await room.postEscalation(await record("O-1"), { id: "e2", question: "Which color?" });
      expect((await next()).waiting).toMatchObject([{ item: "D-1" }, { item: "O-1" }]);

      const asked = (await readTrusted(room)).records.find((each) => each.ref === ref)?.comments[0];
      if (asked?.kind !== "escalation") throw new Error("There is no question on D-1.");
      await room.closeEscalation(ref, asked.ref);
      pull("O-1", "merged");
      expect((await next()).waiting).toEqual([]);
    });

    it("drops a question once a trusted person answered it", async () => {
      const { tracker, room, next, record } = await world(diamond());
      const ref = await record("D-1");
      await room.postEscalation(ref, { id: "e1", question: "Which unit?" });
      tracker.reply("mallory", ref, "Ounces.");
      expect((await next()).waiting).toMatchObject([{ kind: "question", item: "D-1" }]);

      tracker.reply("colin", ref, "Grams.");
      expect((await next()).waiting).toEqual([]);
    });
  });

  describe("what untrusted people do", () => {
    it("changes nothing: a hold, a block and an answer from an outsider", async () => {
      const { tracker, room, next, record } = await world(diamond());
      const ref = await record("D-1");
      await room.postEscalation(ref, { id: "e1", question: "Which unit?" });
      const before = await next();

      tracker.label("mallory", ref, LABELS.hold);
      tracker.label("mallory", ref, LABELS.blocked);
      tracker.label("mallory", await record("diamond"), LABELS.hold);
      tracker.reply("mallory", ref, "Ounces.");

      expect(await next()).toEqual(before);
      expect(ids(before.ready)).toEqual(["D-1"]);
    });
  });
});

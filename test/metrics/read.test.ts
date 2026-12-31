import { describe, expect, it } from "vitest";
import type { CodeHost, Revert } from "../../src/code-host/contract.js";
import { MemoryCodeHost } from "../../src/code-host/memory.js";
import type { Ref } from "../../src/control-room/contract.js";
import { MemoryRoom } from "../../src/control-room/memory/room.js";
import { syncPlan } from "../../src/control-room/sync.js";
import type { Metrics } from "../../src/metrics/read.js";
import { readMetrics } from "../../src/metrics/read.js";
import type { Plan, Spec, WorkItem } from "../../src/model/documents.js";
import type { DiscoveredWork, RunItem } from "../../src/model/records.js";
import { readTrusted } from "../../src/trust/trust.js";
import { at, CLAUDE, CODEX, cycle, entry, GLM, minutes, step } from "./records.js";

const marker = (item: string) => `<!-- hum:evidence item=${item} -->\n## Intent\n\nDelivers ${item}.`;

const workItem = (id: string): WorkItem => ({
  id,
  title: `Item ${id}`,
  type: "build",
  dependsOn: [],
  footprint: { areas: [`area-${id.toLowerCase()}`], paths: [] },
  criteria: [{ id: "AC-1", title: "", text: "It works.", line: 1 }],
  tests: ["Unit."],
  line: 1,
});

function feature(name: string, key: string, items: string[]): { spec: Spec; plan: Plan } {
  return {
    spec: { file: "spec.md", id: name, key, title: name, status: "approved", rules: [], criteria: [], questions: [] },
    plan: {
      file: "plan.md",
      spec: name,
      status: "approved",
      statusLine: 2,
      sharedFiles: [],
      decisions: [],
      items: items.map(workItem),
    },
  };
}

const LIST = feature("shopping-list", "SL", ["SL-1", "SL-2", "SL-3"]);
const PANTRY = feature("pantry", "PA", ["PA-1"]);
const LATER = new Date(at(10_000));

/** A control room olive owns and a code host, with the features synced. Mallory is nobody here. */
async function world(...features: Array<{ spec: Spec; plan: Plan }>) {
  const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
  const room = tracker.as("olive");
  const host = new MemoryCodeHost("olive");
  for (const each of features) await syncPlan(room, each);
  const record = async (id: string): Promise<Ref> => {
    const { records } = await readTrusted(room);
    const found = records.find((r) =>
      r.content.kind === "item" ? r.content.item === id : r.content.kind === "feature" && r.content.feature === id,
    );
    if (!found) throw new Error(`There is no record for ${id}.`);
    return found.ref;
  };
  /** Posts a run of one item on its feature's record. */
  const ran = async (plan: string, item: RunItem, by = "olive", id = `${item.item}-run`) =>
    tracker.as(by).postRunReport(await record(plan), { id, plan, startedAt: at(0), items: [item] });
  const report = (work: Partial<DiscoveredWork> & { defectIn?: string }, by = "olive") =>
    tracker.as(by).fileDiscoveredWork({
      kind: work.defectIn === undefined ? "follow-up" : "defect",
      title: "The list loses an item",
      description: "Adding salt twice drops the pepper.",
      filedBy: by,
      status: "candidate",
      ...work,
    });
  const read = async (codeHost: CodeHost = host, ...wanted: string[]) =>
    readMetrics({ room, codeHost, config: { trustedPeople: ["sam-cook"] } }, LATER, wanted);
  const metrics = async (codeHost: CodeHost = host): Promise<Metrics> => {
    const answer = await read(codeHost);
    if (!answer.ok) throw new Error(answer.message);
    return answer.metrics;
  };
  const item = async (id: string, codeHost: CodeHost = host) => {
    const found = (await metrics(codeHost)).items.find((each) => each.item === id);
    if (!found) throw new Error(`Nothing was measured for ${id}.`);
    return found;
  };
  /** An item's pull request, opened as a draft by olive and marked ready a minute later. */
  const handOver = async (id: string) => {
    const number = host.open({ author: "olive", branch: `hum/${id}`, description: marker(id), draft: true });
    await host.markReady(number);
    return number;
  };
  return { tracker, room, host, record, ran, report, read, metrics, item, handOver };
}

const built = (item: string, given: Partial<RunItem> = {}) =>
  entry(item, {
    steps: [step("build", 0, 60), step("review", 40, 50, { costUsd: 0.5 })],
    reviews: [cycle(50, { minor: 1, changedLines: 100, commentLines: 5 })],
    ...given,
  });

describe("reading the measurements", () => {
  it("measures every item of a feature from its runs and its pull request, in the control room's order", async () => {
    const { host, ran, metrics, handOver } = await world(LIST);
    await ran("shopping-list", built("SL-1"));
    await ran("shopping-list", entry("SL-2", { steps: [step("build", 0, 30, GLM)] }));
    const number = await handOver("SL-1");
    host.wait(120);
    host.merge(number, "colin");

    const measured = await metrics();

    expect(measured.features).toEqual(["shopping-list"]);
    expect(measured.items.map((each) => each.item)).toEqual(["SL-1", "SL-2", "SL-3"]);
    expect(measured.items[0]).toMatchObject({
      feature: "shopping-list",
      title: "Item SL-1",
      runs: ["SL-1-run"],
      pullRequest: { number, state: "merged" },
      builtBy: [CLAUDE],
      reviewedBy: [CODEX],
      buildingMs: minutes(50),
      machineReviewMs: minutes(10),
      personReviewMs: minutes(121),
      minorPer1000: 10,
      commentLinesPer1000: 50,
      cost: { usd: 0.5, steps: 2, reported: 1 },
      reverted: false,
      commitsAfterReady: 0,
      changesRequested: 0,
      defects: 0,
    });
    expect(measured.items[1]).toMatchObject({ runs: ["SL-2-run"], builtBy: [GLM], cost: { steps: 1, reported: 0 } });
    expect(measured.items[1]).not.toHaveProperty("pullRequest");
    expect(measured.items[2]).toMatchObject({ runs: [], builtBy: [] });
    expect(measured.builders.map(({ pairing, items }) => ({ pairing, items }))).toEqual([
      { pairing: "claude-code (opus)", items: ["SL-1"] },
      { pairing: "opencode (openrouter/z-ai/glm-5.3-flash)", items: ["SL-2"] },
    ]);
    expect(measured.reviewers.map(({ pairing, items }) => ({ pairing, items }))).toEqual([
      { pairing: "codex (gpt-5.5)", items: ["SL-1"] },
    ]);
    expect(measured.ignored).toEqual({ records: 0, labels: 0, comments: 0, pullRequests: 0 });
  });

  it("changes nothing in the control room", async () => {
    const { tracker, host, ran, metrics, handOver } = await world(LIST);
    await ran("shopping-list", built("SL-1"));
    host.merge(await handOver("SL-1"), "colin");
    const writes = tracker.writes;

    await metrics();

    expect(tracker.writes).toBe(writes);
  });

  describe("after the hand-over", () => {
    it("sees a merge the default branch reverted, named by its commit or by its pull request", async () => {
      const { host, item, handOver } = await world(LIST);
      const [first, second, third] = [await handOver("SL-1"), await handOver("SL-2"), await handOver("SL-3")];
      for (const number of [first, second, third]) host.merge(number, "colin");
      host.revert(first, "commit");
      host.revert(second, "pull-request");

      expect((await item("SL-1")).reverted).toBe(true);
      expect((await item("SL-2")).reverted).toBe(true);
      expect((await item("SL-3")).reverted).toBe(false);
    });

    it("matches a revert that names the merge by its first characters", async () => {
      const { host, item, handOver } = await world(LIST);
      const number = await handOver("SL-1");
      host.merge(number, "colin");
      host.merge(await handOver("SL-2"), "colin");
      const [merged] = await host.listPullRequests();
      const short: Revert = { at: at(500), commits: [(merged?.mergeCommit ?? "").slice(0, 9)], pullRequests: [] };
      const reverting: CodeHost = Object.assign(Object.create(host), { reverts: async () => [short] });

      expect((await item("SL-1", reverting)).reverted).toBe(true);
      expect((await item("SL-2", reverting)).reverted).toBe(false);
    });

    it("doesn't take a revert older than the merge for a revert of it", async () => {
      const { host, item, handOver } = await world(LIST);
      host.merge(await handOver("SL-1"), "colin");
      const number = await handOver("SL-2");
      host.revert(number, "pull-request");
      host.merge(number, "colin");

      expect((await item("SL-2")).reverted).toBe(false);
    });

    it("asks the default branch nothing while no item is merged", async () => {
      const { host, item, handOver } = await world(LIST);
      await handOver("SL-1");
      const asked: string[] = [];
      const watched: CodeHost = Object.assign(Object.create(host), {
        reverts: async (since: string) => {
          asked.push(since);
          return [];
        },
      });

      expect(await item("SL-1", watched)).not.toHaveProperty("reverted");
      expect(asked).toEqual([]);
    });

    it("counts the commits pushed after the pull request was marked ready, not a merge of the default branch", async () => {
      const { host, item } = await world(LIST);
      host.push("hum/SL-1", "1111111111111111111111111111111111111111");
      const number = host.open({ author: "olive", branch: "hum/SL-1", description: marker("SL-1"), draft: true });
      host.push("hum/SL-1", "2222222222222222222222222222222222222222");
      await host.markReady(number);
      host.push("hum/SL-1", "3333333333333333333333333333333333333333");
      host.push("hum/SL-1", "4444444444444444444444444444444444444444", { merge: true });
      host.push("hum/SL-1", "5555555555555555555555555555555555555555");

      expect((await item("SL-1")).commitsAfterReady).toBe(2);
    });

    it("leaves the commits after ready out when the code host can't give them all", async () => {
      const { host, item, handOver } = await world(LIST);
      await handOver("SL-1");
      const cut: CodeHost = Object.assign(Object.create(host), { commits: async () => undefined });

      const measured = await item("SL-1", cut);

      expect(measured).not.toHaveProperty("commitsAfterReady");
      expect(measured.changesRequested).toBe(0);
    });

    it("counts the changes trusted people asked for, and nobody else's", async () => {
      const { host, item, handOver } = await world(LIST);
      const number = await handOver("SL-1");
      host.requestChanges("colin", number);
      host.requestChanges("mallory", number);
      host.requestChanges("sam-cook", number);

      expect((await item("SL-1")).changesRequested).toBe(2);
    });

    it("says nothing of a pull request that is still a draft, and doesn't read its commits", async () => {
      const { host, item } = await world(LIST);
      const number = host.open({ author: "olive", description: marker("SL-1"), draft: true });
      host.requestChanges("colin", number);
      const refusing: CodeHost = Object.assign(Object.create(host), {
        commits: async () => {
          throw new Error("A draft's commits were read.");
        },
      });

      const measured = await item("SL-1", refusing);

      expect(measured.pullRequest).toEqual({ number, state: "draft" });
      expect(measured).not.toHaveProperty("commitsAfterReady");
      expect(measured).not.toHaveProperty("changesRequested");
    });

    it("counts the defect reports that name a merged item, but not one a person turned down", async () => {
      const { host, room, item, report, handOver } = await world(LIST);
      host.merge(await handOver("SL-1"), "colin");
      await handOver("SL-2");
      await report({ defectIn: "SL-1" });
      await report({ defectIn: "SL-1", title: "The list keeps a deleted item" }, "colin");
      await report({ defectIn: "SL-1", status: "dismissed" });
      await room.closeRecord(await report({ defectIn: "SL-1" }), "not-planned");
      await room.closeRecord(await report({ defectIn: "SL-1", title: "Fixed since" }), "completed");
      await report({ foundIn: "SL-1" });
      await report({ defectIn: "SL-2" });

      expect((await item("SL-1")).defects).toBe(3);
      expect(await item("SL-2")).not.toHaveProperty("defects");
    });
  });

  describe("from people the project doesn't trust", () => {
    it("leaves out a run record, and says how much it ignored", async () => {
      const { ran, metrics } = await world(LIST);
      await ran("shopping-list", built("SL-1"));
      await ran("shopping-list", built("SL-2", { steps: [step("build", 0, 5, { costUsd: 0.01 })] }), "mallory");

      const measured = await metrics();

      expect(measured.items[1]).toMatchObject({ item: "SL-2", runs: [], cost: { steps: 0, reported: 0 } });
      expect(measured.builders.map((group) => group.items)).toEqual([["SL-1"]]);
      expect(measured.ignored).toMatchObject({ comments: 1 });
    });

    it("leaves out a pull request and a defect report", async () => {
      const { host, metrics, report, handOver } = await world(LIST);
      host.merge(await handOver("SL-1"), "colin");
      host.merge(host.open({ author: "mallory", description: marker("SL-2") }), "mallory");
      await report({ defectIn: "SL-1" }, "mallory");

      const measured = await metrics();

      expect(measured.items[0]).toMatchObject({ item: "SL-1", defects: 0 });
      expect(measured.items[1]).not.toHaveProperty("pullRequest");
      expect(measured.ignored).toEqual({ records: 1, labels: 0, comments: 0, pullRequests: 1 });
    });

    it("keeps the run of someone the settings allow", async () => {
      const { ran, item } = await world(LIST);
      await ran("shopping-list", built("SL-1"), "sam-cook");

      expect((await item("SL-1")).runs).toEqual(["SL-1-run"]);
    });
  });

  describe("the runs of an item", () => {
    it("are every run of its feature that started it, oldest first", async () => {
      const { ran, item } = await world(LIST);
      await ran("shopping-list", built("SL-1", { ciFixRounds: 1 }), "olive", "first");
      await ran("shopping-list", built("SL-1", { ciFixRounds: 2 }), "colin", "second");

      expect(await item("SL-1")).toMatchObject({ runs: ["first", "second"], ciFixRounds: 3, reviewCycles: 2 });
    });

    it("aren't a run that holds the item without having started it, or a run of another plan", async () => {
      const { ran, item } = await world(LIST, PANTRY);
      await ran("shopping-list", { ...built("SL-1"), startedAt: undefined });
      await ran("shopping-list", built("PA-1"));
      const elsewhere = { ...built("SL-1"), item: "SL-1" };
      await ran("pantry", elsewhere);

      expect((await item("SL-1")).runs).toEqual([]);
      expect((await item("PA-1")).runs).toEqual([]);
    });
  });

  describe("the features measured", () => {
    it("are all of them when none is named, and only the ones named otherwise", async () => {
      const { ran, read, host } = await world(LIST, PANTRY);
      await ran("pantry", built("PA-1"));

      const all = await read();
      const one = await read(host, "pantry");

      expect(all).toMatchObject({ ok: true, metrics: { features: ["shopping-list", "pantry"] } });
      expect(one).toMatchObject({
        ok: true,
        metrics: { features: ["pantry"], items: [{ item: "PA-1", runs: ["PA-1-run"] }] },
      });
    });

    it("refuses a name the control room doesn't hold, and says the ones it does", async () => {
      const { read, host } = await world(LIST, PANTRY);

      expect(await read(host, "pantry", "units", "labels")).toEqual({
        ok: false,
        message: "The control room holds no feature named units or labels. It holds: shopping-list, pantry.",
      });
    });

    it("are none in a control room nothing was synced to", async () => {
      const { read, host } = await world();

      expect(await read()).toEqual({
        ok: true,
        metrics: {
          features: [],
          items: [],
          builders: [],
          reviewers: [],
          ignored: { records: 0, labels: 0, comments: 0, pullRequests: 0 },
        },
      });
      expect(await read(host, "pantry")).toEqual({
        ok: false,
        message: "The control room holds no feature named pantry. It holds none yet.",
      });
    });

    it("count a feature and an item once when the control room holds two records of them", async () => {
      const { room, ran, metrics, record } = await world(LIST);
      const { records } = await readTrusted(room);
      const [parent, first] = records;
      if (parent?.content.kind !== "feature" || first?.content.kind !== "item") {
        throw new Error("The control room doesn't start with a feature and its first item.");
      }
      await room.createRecord({ ...first.content, title: "A copy" });
      await room.createRecord({ ...parent.content, title: "A copy" });
      await ran("shopping-list", built("SL-1"));
      expect(await record("SL-1")).toBe("2");

      const measured = await metrics();

      expect(measured.features).toEqual(["shopping-list"]);
      expect(measured.items.map(({ item, title }) => ({ item, title }))).toEqual([
        { item: "SL-1", title: "Item SL-1" },
        { item: "SL-2", title: "Item SL-2" },
        { item: "SL-3", title: "Item SL-3" },
      ]);
    });
  });
});

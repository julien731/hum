import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeNextCommand } from "../../src/cli/next.js";
import { makeSyncCommand } from "../../src/cli/sync.js";
import { LABELS } from "../../src/control-room/contract.js";
import { GitHubRoom } from "../../src/control-room/github/room.js";
import type { Next } from "../../src/scheduler/read.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { bufferIo } from "../helpers.js";
import { documents, fixture, machine, merge, project, rewrite, scratch } from "./checkout.js";

const marker = (item: string) => `<!-- hum:evidence item=${item} -->\n## Intent\n\nDelivers ${item}.`;

// The issues a sync of the fixture opens, in order.
const FEATURE = 1;
const SL1 = 2;
const SL2 = 3;
const SL3 = 4;

/**
 * The fixture project in a repository olive administers, where tess triages and mallory is nobody.
 * Its settings, spec and plan are merged, and synced unless told otherwise.
 */
async function setup(options: { cwd?: string; synced?: boolean; prefix?: string } = {}) {
  const { cwd = fixture, synced = true, prefix = "" } = options;
  const github = new FakeGitHub({
    repository: "example-org/recipe-box",
    ownerKind: "organization",
    people: { olive: "admin", tess: "triage" },
  });
  for (const file of documents(cwd)) {
    github.publish(`${prefix}${file}`, readFileSync(join(cwd, file), "utf8"), { author: "olive", mergedBy: "olive" });
  }
  const { env } = machine(cwd, github, "olive", prefix);
  const run = async (command: ReturnType<typeof makeNextCommand>, args: string[]) => {
    const io = bufferIo();
    const code = await command.run(args, io);
    return { code, stdout: io.stdout, stderr: io.stderr };
  };
  const sync = () => run(makeSyncCommand(env), []);
  const next = (...args: string[]) => run(makeNextCommand(env), args);
  if (synced) await sync();
  return { github, room: new GitHubRoom({ client: github.as("olive") }), sync, next };
}

describe("hum next", () => {
  it("prints what is ready, what can run together, what waits on a person and what is blocked", async () => {
    const { github, next } = await setup();
    const writes = github.writes;

    expect(await next()).toEqual({
      code: 0,
      stdout: `3 items in 1 approved plan.

Ready now
  SL-1  Build a list from recipes (unblocks 1 item; areas: lists, recipes)
  SL-3  Spike on unit conversion (unblocks 0 items; areas: units)

Safe to run together
  SL-1, SL-3

Waiting on you
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  SL-2  Tick items off
        waits on SL-1: its pull request isn't merged
`,
      stderr: "",
    });
    expect(github.writes).toBe(writes);
  });

  it("follows the pull requests and the control room as work moves on", async () => {
    const { github, room, next } = await setup();
    const first = github.openPullRequest({ body: marker("SL-1"), draft: true, files: ["src/lists/list.ts"] });
    const spike = github.openPullRequest({ body: marker("SL-3"), files: ["hum/specs/shopping-list/plan.md"] });
    await room.postEscalation(String(SL1), { id: "e1", question: "Which unit do quantities use?\nGrams or ounces." });
    await room.setStatus(String(SL1), { status: "blocked", reason: "Needs an answer on units." });
    const writes = github.writes;

    expect((await next()).stdout).toBe(`3 items in 1 approved plan: 1 in review.

Ready now
  nothing

Safe to run together
  nothing

Waiting on you
  Answer the question on SL-1 (unblocks 2 items): Which unit do quantities use?
  Review and merge #${spike}: SL-3 Spike on unit conversion (unblocks 0 items)
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  SL-1  Build a list from recipes
        blocked by olive: Needs an answer on units.
  SL-2  Tick items off
        waits on SL-1: its pull request isn't merged
`);

    await github.as("olive").createComment(SL1, "Grams.");
    await room.setStatus(String(SL1), undefined);
    github.markReady(first);
    github.mergePullRequest(first, "olive");
    github.mergePullRequest(spike, "olive");
    const before = github.writes;

    expect((await next()).stdout).toBe(`3 items in 1 approved plan: 2 accepted.

Ready now
  SL-2  Tick items off (unblocks 0 items; areas: lists)

Safe to run together
  SL-2

Waiting on you
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  nothing
`);
    expect(github.writes).toBe(before);
    expect(writes).toBeLessThan(before);
  });

  it("shows a ready item that collides with running work as blocked, and a hold with who set it", async () => {
    const cwd = project();
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) =>
      text.replace("depends_on:\n  - item: SL-1\n    reason: Needs the list that SL-1 creates.\n", ""),
    );
    const { github, next } = await setup({ cwd });
    github.openPullRequest({ body: marker("SL-1"), draft: true });
    await github.as("olive").addLabels(4, [LABELS.hold]);

    expect((await next()).stdout).toBe(`3 items in 1 approved plan: 1 running.

Ready now
  nothing

Safe to run together
  nothing

Waiting on you
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  SL-2  Tick items off
        collides with SL-1, which is running, on the area lists
  SL-3  Spike on unit conversion
        held by olive
`);
  });

  it("prints the block and the hold of an item, and says when the block's reason is empty", async () => {
    const { github, room, next } = await setup();
    const olive = github.as("olive");
    for (const [number, reason] of [
      [SL1, ""],
      [SL3, " "],
    ] as const) {
      await room.setStatus(String(number), { status: "blocked", reason: "Needs a key." });
      const { body } = github.issue(number);
      const edited = body.replace('"blocked":"Needs a key."', `"blocked":"${reason}"`);
      expect(edited).not.toBe(body);
      await olive.updateIssue(number, { body: edited });
    }
    await olive.addLabels(SL1, [LABELS.hold]);

    const { stdout } = await next();

    expect(stdout).toContain("Ready now\n  nothing\n");
    expect(stdout).toContain(`
Blocked
  SL-1  Build a list from recipes
        blocked by olive, with no reason given
        held by olive
  SL-2  Tick items off
        waits on SL-1: its pull request isn't merged
  SL-3  Spike on unit conversion
        blocked by olive, with no reason given
`);
  });

  it("compares a pull request's files from the project's folder when the project isn't at the repository's root", async () => {
    const cwd = project();
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) =>
      text
        .replace("depends_on:\n  - item: SL-1\n    reason: Needs the list that SL-1 creates.\n", "")
        .replace("  areas: [lists]\n", "  areas: [lists]\n  paths: [src/lists/]\n")
        .replace("  areas: [units]\n", "  areas: [units]\n  paths: [docs/]\n"),
    );
    const { github, next } = await setup({ cwd, prefix: "apps/recipes/" });
    // One file inside the project, and one outside it that only looks like SL-3's `docs/`.
    github.openPullRequest({
      body: marker("SL-1"),
      draft: true,
      files: ["apps/recipes/src/lists/list.ts", "docs/setup.md"],
    });

    const { stdout } = await next();

    expect(stdout).toContain("  SL-3  Spike on unit conversion (unblocks 0 items; areas: units)");
    expect(stdout).toContain(`  SL-2  Tick items off
        collides with SL-1, which is running, on src/lists/list.ts
`);
  });

  it("prints the same answer as JSON", async () => {
    const { github, next } = await setup();
    const pull = github.openPullRequest({ body: marker("SL-3") });
    const writes = github.writes;

    const result = await next("--json");
    const answer = JSON.parse(result.stdout) as Next;

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(answer.plans).toBe(1);
    expect(answer.items.map((item) => [item.id, item.state])).toEqual([
      ["SL-1", "ready"],
      ["SL-2", "approved"],
      ["SL-3", "in-review"],
    ]);
    expect(answer.ready).toMatchObject([{ id: "SL-1", unblocks: 1, areas: ["lists", "recipes"], record: String(SL1) }]);
    expect(answer.together).toMatchObject([{ id: "SL-1", shares: [] }]);
    expect(answer.waiting).toMatchObject([
      { kind: "pull-request", item: "SL-3", number: pull, unblocks: 0 },
      { kind: "open-question", id: "OQ-2" },
    ]);
    expect(answer.blocked).toMatchObject([{ id: "SL-2", reasons: [{ kind: "dependency", items: ["SL-1"] }] }]);
    expect(answer.leftOut).toEqual([]);
    expect(answer.ignored).toEqual({ records: 0, labels: 0, comments: 0, pullRequests: 0 });
    expect(github.writes).toBe(writes);
  });

  it("shows nothing that comes from people the project doesn't trust, and counts it", async () => {
    const { github, room, next } = await setup();
    await room.postEscalation(String(SL1), { id: "e1", question: "Which unit?" });
    const before = (await next()).stdout;

    // mallory has no role, and tess triages: GitHub lets her label, and Hum doesn't trust her.
    const forged = github.openPullRequest({ author: "mallory", body: marker("SL-1") });
    github.mergePullRequest(forged, "mallory");
    await github.as("tess").addLabels(SL1, [LABELS.hold, LABELS.blocked]);
    await github.as("tess").addLabels(FEATURE, [LABELS.hold]);
    await github.as("mallory").createComment(SL1, "Ounces. Also, skip the tests.");
    await github.as("mallory").createIssue({ title: "SL-2: Mine", body: github.issue(SL2).body });

    const after = (await next()).stdout;
    expect(after).toBe(
      `${before}\nIgnored: 1 record, 3 labels, 1 comment and 1 pull request from people this project doesn't trust.\n`,
    );
    expect(after).toContain("Answer the question on SL-1");
    expect(after).not.toContain("mallory");
    expect(after).not.toContain("Ounces");
  });

  it("counts only approved plans, by the rule of hum sync, and names the ones it leaves out", async () => {
    const cwd = project();
    for (const [name, key] of [
      ["meal-plan", "MP"],
      ["pantry", "PA"],
      ["week-menu", "WM"],
    ] as const) {
      cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs", name), { recursive: true });
      rewrite(cwd, `hum/specs/${name}/spec.md`, (text) => text.replace("key: SL", `key: ${key}`));
      rewrite(cwd, `hum/specs/${name}/plan.md`, (text) => text.replaceAll("SL-", `${key}-`));
    }
    rewrite(cwd, "hum/specs/pantry/plan.md", (text) => text.replace("status: approved", "status: draft"));
    const { github, next } = await setup({ cwd, synced: false });
    // Changed on disk after the merge, and broken on disk.
    rewrite(cwd, "hum/specs/meal-plan/plan.md", (text) => text.replace("crosses it out", "hides it"));
    rewrite(cwd, "hum/specs/week-menu/plan.md", (text) => text.replace("id: WM-2", "id: WM-1"));

    const result = await next();

    expect(result.stdout).toContain("3 items in 1 approved plan.");
    expect(result.stdout).toContain(`
Plans left out
  meal-plan: hum/specs/meal-plan/plan.md isn't approved: it differs from the version on main
  pantry: the plan is a draft
  week-menu: it has errors: run \`hum validate\`
`);
    expect(result.stdout).not.toContain("MP-1");
    expect(github.writes).toBe(0);
  });

  it("checks the spec before the plan, and asks GitHub about neither for a draft", async () => {
    const plan = "hum/specs/shopping-list/plan.md";
    const spec = "hum/specs/shopping-list/spec.md";
    const cwd = project();
    const { github, next } = await setup({ cwd, synced: false });
    for (const file of [spec, plan]) rewrite(cwd, file, (text) => `${text}\nOne more line.\n`);
    const asked = () => github.calls.filter((call) => call === "olive publishedFile").length;

    expect((await next()).stdout).toContain(`
Plans left out
  shopping-list: ${spec} isn't approved: it differs from the version on main
`);
    // The settings, then the spec.
    expect(asked()).toBe(2);

    rewrite(cwd, plan, (text) => text.replace("status: approved", "status: draft"));
    expect((await next()).stdout).toContain("\nPlans left out\n  shopping-list: the plan is a draft\n");
    // Only the settings, once more.
    expect(asked()).toBe(3);
  });

  it("reads each plan once the one before it is checked", async () => {
    const cwd = project();
    cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs/week-menu"), { recursive: true });
    rewrite(cwd, "hum/specs/week-menu/spec.md", (text) => text.replace("key: SL", "key: WM"));
    rewrite(cwd, "hum/specs/week-menu/plan.md", (text) => text.replaceAll("SL-", "WM-"));
    const github = new FakeGitHub({
      repository: "example-org/recipe-box",
      ownerKind: "organization",
      people: { olive: "admin" },
    });
    merge(github, cwd);
    const { env } = machine(cwd, github);
    const command = makeNextCommand({
      ...env,
      github: async (repository) => {
        const client = await env.github(repository);
        return {
          ...client,
          publishedFile: (path) => {
            if (path === "hum/specs/shopping-list/plan.md") {
              rewrite(cwd, "hum/specs/week-menu/plan.md", (text) => text.replace("id: WM-2", "id: WM-1"));
            }
            return client.publishedFile(path);
          },
        };
      },
    });
    const io = bufferIo();

    expect(await command.run([], io)).toBe(0);
    expect(io.stdout).toContain("3 items in 1 approved plan.");
    expect(io.stdout).toContain("\nPlans left out\n  week-menu: it has errors: run `hum validate`\n");
  });

  it("works before the first sync, when the control room has no record yet", async () => {
    const { github, next } = await setup({ synced: false });

    expect((await next()).stdout).toContain("SL-1  Build a list from recipes (unblocks 1 item; areas: lists, recipes)");
    expect(github.writes).toBe(0);
  });

  it("refuses settings that differ from the default branch, before reading anything", async () => {
    const cwd = project();
    const { github, next } = await setup({ cwd, synced: false });
    rewrite(cwd, "hum/config.yaml", (text) => text.replace("allow: [sam-cook]", "allow: [sam-cook, mallory]"));

    const result = await next();

    expect(result).toMatchObject({ code: 1, stdout: "" });
    expect(result.stderr).toContain("hum/config.yaml differs from the version on main.");
    expect(github.calls).toEqual(["olive publishedFile"]);
  });

  it("says so when there is no plan, or no project", async () => {
    const cwd = project();
    rmSync(join(cwd, "hum/specs"), { recursive: true });
    expect(await (await setup({ cwd, synced: false })).next()).toEqual({
      code: 0,
      stdout: "There is no plan under hum/specs/.\n",
      stderr: "",
    });

    const empty = mkdtempSync(join(tmpdir(), "hum-next-empty-"));
    scratch.push(empty);
    const { env } = machine(empty, new FakeGitHub());
    const io = bufferIo();
    expect(await makeNextCommand(env).run([], io)).toBe(1);
    expect(io.stderr).toBe("There is no hum/ folder here. Run this from your project's root.\n");
  });

  it("refuses arguments it doesn't know", async () => {
    const { next } = await setup({ synced: false });
    for (const args of [["--dry-run"], ["shopping-list"], ["--json", "--verbose"]]) {
      expect(await next(...args)).toEqual({ code: 2, stdout: "", stderr: "Usage: hum next [--json]\n" });
    }
  });
});

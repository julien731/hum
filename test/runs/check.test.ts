import { describe, expect, it } from "vitest";
import { LABELS } from "../../src/control-room/contract.js";
import { readCachedItem } from "../../src/runs/cache.js";
import { rewrite } from "../cli/checkout.js";
import { evidence, ISSUES, rig, written } from "./rig.js";

const rewriteChecks = (cwd: string, change: (text: string) => string) => rewrite(cwd, "hum/config.yaml", change);

const TEST = "src/lists/list.test.ts";
const test = `import { expect, it } from "vitest";

it("adds quantities", () => {
  expect(add("2 g", "3 g")).toBe("5 g");
});

it("keeps units apart", () => {
  expect(add("2 g", "1 cup")).toBe("2 g + 1 cup");
});
`;

async function started(options: Parameters<typeof rig>[0] = {}) {
  const r = await rig({ base: { [TEST]: test }, ...options });
  await r.main.start("SL-1");
  const commit = r.main.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });
  return { r, clone: r.main, commit };
}

describe("checking an item", () => {
  it("runs the project's checks in order, then Hum's own, and records that they passed", async () => {
    const { r, clone, commit } = await started();
    r.pass(20);

    const result = await clone.check("SL-1");

    expect(clone.ran).toEqual(["npm test", "npm run lint"]);
    expect(result).toEqual({
      ok: true,
      out: `Checks for SL-1 on ${commit.slice(0, 9)}:
  ✓ Tests (npm test)
  ✓ Lint (npm run lint)
  ✓ The guard on tests
  ✓ The comment check

Every check passed. \`hum item push SL-1\` pushes this commit.
`,
      err: "",
      budget: expect.stringContaining("time 20m of 4h (3h 40m left) | local fix rounds 0 of 2 (2 left)"),
    });
    const { item } = await r.run();
    expect(item.checks).toEqual({
      commit,
      at: "2026-12-01T09:20:00Z",
      results: [
        { name: "Tests", passed: true },
        { name: "Lint", passed: true },
        { name: "The guard on tests", passed: true },
        { name: "The comment check", passed: true },
      ],
    });
    expect(readCachedItem(clone.cache, "SL-1")?.item).toEqual(item);
  });

  it("runs every check even after one failed, and prints the end of what the failing one said", async () => {
    const { r, clone, commit } = await started();
    const noise = Array.from({ length: 70 }, (_, n) => `line ${n + 1}`).join("\n");
    clone.commands["npm test"] = {
      passed: false,
      output: `${noise}\n\u001b[31mFAIL\u001b[0m src/lists/list.test.ts\n`,
    };

    const result = await clone.check("SL-1");

    expect(clone.ran).toEqual(["npm test", "npm run lint"]);
    expect(result.ok).toBe(false);
    expect(result.err).toBe(`1 of 4 checks failed on ${commit.slice(0, 9)}.\n`);
    expect(result.out).toContain("  ✗ Tests (npm test)\n  ✓ Lint (npm run lint)\n  ✓ The guard on tests\n");
    expect(result.out).toContain("Tests failed (npm test). It ended with:\n  … 11 lines before these\n  line 12\n");
    expect(result.out).toMatch(/ {2}line 70\n {2}FAIL src\/lists\/list\.test\.ts\n$/);
    expect(result.out).not.toContain("line 11\n");
    expect((await r.run()).item.checks?.results[0]).toEqual({ name: "Tests", passed: false });
  });

  it("doesn't count a first failure, nor the same commit checked twice", async () => {
    const { r, clone } = await started();
    clone.commands["npm test"] = { passed: false, output: "FAIL\n" };

    await clone.check("SL-1");
    const again = await clone.check("SL-1");

    expect(again.ok).toBe(false);
    expect(again.budget).toContain("local fix rounds 0 of 2 (2 left)");
    expect((await r.run()).item.localFixRounds).toBe(0);
  });

  it("counts a run that fails after a fix as a local fix round", async () => {
    const { r, clone } = await started();
    clone.commands["npm test"] = { passed: false, output: "FAIL\n" };
    await clone.check("SL-1");

    const fix = clone.commit({ "src/lists/list.ts": "export const add = () => 1;\n" });
    const result = await clone.check("SL-1");

    expect(result.ok).toBe(false);
    expect(result.err).toBe(
      `1 of 4 checks failed on ${fix.slice(0, 9)}. They failed after a fix, which counts as a local fix round.\n`,
    );
    expect(result.budget).toContain("local fix rounds 1 of 2 (1 left)");
    expect((await r.run()).item.localFixRounds).toBe(1);
  });

  it("counts nothing for a fix that passes, nor for a failure that follows a pass", async () => {
    const { r, clone } = await started();
    clone.commands["npm test"] = { passed: false, output: "FAIL\n" };
    await clone.check("SL-1");

    clone.commands["npm test"] = { passed: true };
    clone.commit({ "src/lists/list.ts": "export const add = () => 1;\n" });
    expect((await clone.check("SL-1")).ok).toBe(true);

    clone.commands["npm test"] = { passed: false, output: "FAIL\n" };
    clone.commit({ "src/lists/more.ts": "export const more = 1;\n" });
    expect((await clone.check("SL-1")).ok).toBe(false);

    expect((await r.run()).item.localFixRounds).toBe(0);
  });

  it("stops the item when a fix fails with no local fix round left, and still prints what failed", async () => {
    const { r, clone } = await started();
    clone.commands["npm test"] = { passed: false, output: "FAIL\n" };
    await clone.check("SL-1");
    for (const n of [1, 2]) {
      clone.commit({ "src/lists/list.ts": `export const add = () => ${n};\n` });
      await clone.check("SL-1");
    }
    expect((await r.run()).item.localFixRounds).toBe(2);

    const last = clone.commit({ "src/lists/list.ts": "export const add = () => 3;\n" });
    const result = await clone.check("SL-1");

    expect(result.ok).toBe(false);
    expect(result.out).toContain(`Checks for SL-1 on ${last.slice(0, 9)}:\n  ✗ Tests (npm test)`);
    expect(result.err).toContain("SL-1 reached its limit of 2 local fix rounds. It is blocked");
    const { item } = await r.run();
    expect(item).toMatchObject({ outcome: "blocked", localFixRounds: 2, checks: { commit: last } });
    expect(item.blocks.at(-1)).toMatchObject({ limit: "local-fix-rounds" });
    expect(r.labels("SL-1")).toContain("hum:blocked");

    // The answer grants the limit once more, and the next failing fix counts against it.
    await r.reply("colin", "SL-1", "Go on, the suite was broken on main.");
    await clone.start("SL-1");
    clone.commit({ "src/lists/list.ts": "export const add = () => 4;\n" });
    const next = await clone.check("SL-1");
    expect(next.budget).toContain("local fix rounds 3 of 4 (1 left)");
  });

  it("refuses to run once the item's time has run out, and stops it", async () => {
    const { r, clone } = await started();
    r.pass(4 * 60);

    const result = await clone.check("SL-1");

    expect(clone.ran).toEqual([]);
    expect(result.err).toContain("SL-1 reached its limit of 4h of run time.");
    expect((await r.run()).item.outcome).toBe("blocked");
  });

  it("gives a check the run time the item has left, and stops the item when a check uses it up", async () => {
    const { r, clone } = await started();
    r.pass(3 * 60 + 30);
    const given: number[] = [];
    const workspace = clone.env.workspace();
    const run = workspace.run.bind(workspace);
    workspace.run = (command, timeoutMs) => {
      given.push(timeoutMs);
      r.pass(30);
      return { ...run(command, timeoutMs), passed: false, timedOut: true, output: "still going\n" };
    };

    const result = await clone.check("SL-1");

    expect(given).toEqual([30 * 60_000, 1000]);
    expect(result.out).toContain("Tests failed (npm test), stopped when the item's run time ran out. It ended with:");
    expect(result.err).toContain("SL-1 reached its limit of 4h of run time.");
  });

  it("refuses on another branch, and with changes that aren't committed", async () => {
    const { r, clone } = await started();
    clone.loose.push("src/lists/list.ts", "notes.txt");

    const dirty = await clone.check("SL-1");

    expect(dirty.ok).toBe(false);
    expect(dirty.err).toBe(
      "These files have changes that aren't committed:\n  src/lists/list.ts\n  notes.txt\nCommit them first, or remove them: the checks run on what a push would send. The evidence file passed with --evidence is left out, unless the commit holds a file at its path.\n",
    );
    expect(dirty.budget).toContain("Budget for SL-1");

    clone.loose.length = 0;
    clone.checkout("main");
    const elsewhere = await clone.check("SL-1");

    expect(elsewhere.err).toBe(
      "This checkout is on the branch main, and SL-1 is built on hum/SL-1. `hum item start SL-1` switches to it.\n",
    );
    expect(clone.ran).toEqual([]);
    expect((await r.run()).item.checks).toBeUndefined();
  });

  it("refuses an item someone the project trusts blocked in the control room, and runs nothing", async () => {
    const { r, clone } = await started();
    await r.github.as("colin").addLabels(ISSUES["SL-1"], [LABELS.blocked]);
    const writes = r.github.writes;

    const blocked = await clone.check("SL-1");

    expect(blocked.ok).toBe(false);
    expect(blocked.err).toBe(
      "SL-1 is blocked by colin, with no reason given. Whoever blocked it lifts the block in the control room: run `hum item start SL-1` after that.\n",
    );
    expect(blocked.budget).toContain("Budget for SL-1");
    expect(clone.ran).toEqual([]);
    expect(r.github.writes).toBe(writes);
    expect((await r.run()).item.checks).toBeUndefined();

    await r.github.as("colin").removeLabel(ISSUES["SL-1"], LABELS.blocked);
    expect((await clone.check("SL-1")).ok).toBe(true);
  });

  it("isn't stopped by a block from someone the project doesn't trust", async () => {
    const { r, clone } = await started();
    await r.github.as("tess").addLabels(ISSUES["SL-1"], [LABELS.blocked]);

    expect((await clone.check("SL-1")).ok).toBe(true);
  });

  it("leaves out the evidence file it is given, but not a file the commit holds that is passed as evidence", async () => {
    const { r, clone } = await started();
    clone.commit({ "package.json": '{ "scripts": { "test": "vitest run" } }\n' });
    clone.loose.push("package.json");

    const tracked = await clone.check("SL-1", written(["AC-1", "AC-2"]), "package.json");

    expect(tracked.ok).toBe(false);
    expect(tracked.err).toContain("These files have changes that aren't committed:\n  package.json\n");
    expect(clone.ran).toEqual([]);
    expect((await r.run()).item.checks).toBeUndefined();

    clone.loose.length = 0;
    clone.loose.push("notes/evidence.md");
    const spared = await clone.check("SL-1", written(["AC-1", "AC-2"]), "./notes/evidence.md");

    expect(spared.ok).toBe(true);
  });

  it("records nothing when a passing command changed a committed file that is passed as evidence", async () => {
    const { r, clone } = await started();
    clone.commit({ "package.json": '{ "scripts": { "test": "vitest run" } }\n' });
    clone.commands["npm test"] = () => {
      clone.loose.push("package.json");
      return {};
    };

    const result = await clone.check("SL-1", written(["AC-1", "AC-2"]), "package.json");

    expect(result.ok).toBe(false);
    expect(result.err).toContain("The check commands changed these files");
    expect(result.err).toContain("\n  package.json\n");
    expect((await r.run()).item.checks).toBeUndefined();
  });

  it("records nothing when a command that passed changed the files it tested, or moved the checkout", async () => {
    const { r, clone } = await started();
    const head = clone.head() as string;
    clone.commands["npm test"] = () => {
      clone.loose.push("test/fixtures/list.json");
      return {};
    };

    const changed = await clone.check("SL-1");

    expect(changed.ok).toBe(false);
    expect(changed.err).toBe(
      `The check commands changed these files, so they didn't run on ${head.slice(0, 9)} as it was committed:\n  test/fixtures/list.json\nNothing is recorded. Make the command leave the checkout as it finds it, or commit what it changes, then run the checks again.\n`,
    );
    expect((await r.run()).item.checks).toBeUndefined();

    clone.loose.length = 0;
    clone.commands["npm test"] = () => {
      clone.commit({ "test/fixtures/list.json": "[]\n" });
      return {};
    };
    const moved = await clone.check("SL-1");

    expect(moved.ok).toBe(false);
    expect(moved.err).toContain(`A check command moved the checkout off ${head.slice(0, 9)}, so the checks didn't run`);
    expect((await r.run()).item.checks).toBeUndefined();
  });

  it("still reports a command that failed when it changed files too", async () => {
    const { r, clone } = await started();
    clone.commands["npm test"] = () => {
      clone.loose.push("test/fixtures/list.json");
      return { passed: false, output: "1 failed\n" };
    };

    const result = await clone.check("SL-1");

    expect(result.out).toContain("Tests failed (npm test). It ended with:\n  1 failed");
    expect((await r.run()).item.checks?.results[0]).toEqual({ name: "Tests", passed: false });
  });

  it("refuses an item that isn't started, and one that waits on a person", async () => {
    const r = await rig();

    expect((await r.main.check("SL-1")).err).toBe("SL-1 has no run under way. Start it with `hum item start SL-1`.\n");

    await r.main.start("SL-1");
    await r.main.block("SL-1", { reason: "The spec doesn't say which unit wins." });

    expect((await r.main.check("SL-1")).err).toContain(
      "SL-1 is already blocked: The spec doesn't say which unit wins.",
    );
  });

  it("fails for a weakened test and for a comment that cites an ID, and says how to answer", async () => {
    const { clone, commit } = await started();
    const weaker = test.replace('  expect(add("2 g", "1 cup")).toBe("2 g + 1 cup");\n', "");
    const head = clone.commit({ [TEST]: weaker, "src/lists/add.ts": "// SL-1, AC-2: adds quantities.\nexport {};\n" });

    const result = await clone.check("SL-1");

    expect(head).not.toBe(commit);
    expect(result.ok).toBe(false);
    expect(result.err).toBe(`2 of 4 checks failed on ${head.slice(0, 9)}.\n`);
    expect(result.out).toBe(`Checks for SL-1 on ${head.slice(0, 9)}:
  ✓ Tests (npm test)
  ✓ Lint (npm run lint)
  ✗ The guard on tests
  ✗ The comment check

The guard on tests found:
  ${TEST}: the test "keeps units apart" has fewer assertions: 1 before, 0 now
A test that guards behaviour stays, and stays as strict. Put back what was lost, or say why it goes under "## Deviations" in the evidence, in an entry that names the file and repeats what its line here has in quotes or backticks.

The comment check found:
  src/lists/add.ts:1: a comment cites the work item SL-1
  src/lists/add.ts:1: a comment cites the acceptance criterion AC-2
A comment says what the code can't, not which item, criterion or pull request it came from. Take these out, or say why one stays under "## Deviations" in the evidence, in an entry that names the file and what the comment cites.
`);
  });

  it("lets a finding stand when the evidence it is given explains it", async () => {
    const { r, clone } = await started();
    clone.commit({ [TEST]: undefined, "src/lists/add.ts": "// See AC-2.\nexport {};\n" });
    const deviations = [
      `- \`${TEST}\` is deleted: the list moves to the server in SL-3, and its tests with it.`,
      "- `src/lists/add.ts` cites AC-2 on purpose: the header is generated from the plan.",
    ].join("\n");

    const without = await clone.check("SL-1");
    const withIt = await clone.check("SL-1", written(["AC-1", "AC-2"], deviations));

    expect(without.ok).toBe(false);
    expect(withIt.ok).toBe(true);
    expect(withIt.out).toContain(
      "  ✓ The guard on tests (1 explained in the evidence)\n  ✓ The comment check (1 explained in the evidence)\n",
    );
    expect((await r.run()).item.localFixRounds).toBe(0);
  });

  it("reads the explanations from the pull request once there is one", async () => {
    const { r, clone } = await started();
    clone.commit({ "src/lists/add.ts": "// See AC-2.\nexport {};\n" });
    r.github.openPullRequest({
      body: `${evidence("SL-1")}\n\n## Deviations\n\n- \`src/lists/add.ts\` cites AC-2: generated.\n`,
      draft: true,
      head: "hum/SL-1",
    });

    expect((await clone.check("SL-1")).ok).toBe(true);
  });

  it("leaves the comment check out when the project turns it off", async () => {
    const { r, clone } = await started({
      prepare: (cwd) => rewriteChecks(cwd, (text) => text.replace("  tests:", "  comments: false\n  tests:")),
    });
    clone.commit({ "src/lists/add.ts": "// See AC-2.\nexport {};\n" });

    const result = await clone.check("SL-1");

    expect(result.ok).toBe(true);
    expect(result.out).not.toContain("The comment check");
    expect((await r.run()).item.checks?.results.map((each) => each.name)).toEqual([
      "Tests",
      "Lint",
      "The guard on tests",
    ]);
  });

  it("says so when the project sets no check command, and still runs its own", async () => {
    const { clone } = await started({
      prepare: (cwd) => rewriteChecks(cwd, (text) => text.replace(/^checks:\n(?: .*\n)+/m, "")),
    });

    const result = await clone.check("SL-1");

    expect(clone.ran).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.out).toContain(
      "  No check command is set under `checks` in hum/config.yaml.\n  ✓ The guard on tests\n  ✓ The comment check\n",
    );
  });

  it("changes nothing but the run's record", async () => {
    const { r, clone } = await started();
    const before = r.github.writes;

    await clone.check("SL-1");

    // One comment edited: the run's report.
    expect(r.github.writes - before).toBe(1);
    expect(r.github.issue(ISSUES.feature).thread).toHaveLength(1);
    expect(r.labels("SL-1")).toContain("hum:in-progress");
  });
});

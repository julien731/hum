import { describe, expect, it } from "vitest";
import { parseEvidence } from "../../src/formats/evidence.js";
import { writeMark } from "../../src/runs/cache.js";
import { rewrite } from "../cli/checkout.js";
import { type Clone, ISSUES, type Rig, rig, written } from "./rig.js";

const CRITERIA = ["AC-1", "AC-2"];
const EVIDENCE = written(CRITERIA);
const short = (commit: string) => commit.slice(0, 9);

/** An item with one commit whose checks passed, in a session that reported its tool and its model. */
async function checked(options: Parameters<typeof rig>[0] = {}) {
  const r = await rig(options);
  const clone = r.clone({ variables: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "ses_1" } });
  writeMark(clone.cache, "ses_1", { tool: "claude-code", model: "opus" });
  await clone.start("SL-1");
  const commit = clone.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });
  await clone.check("SL-1");
  return { r, clone, commit };
}

/** A fix on a new commit, checked. */
async function fixed(clone: Clone, n: number): Promise<string> {
  const commit = clone.commit({ "src/lists/list.ts": `export const add = () => ${n};\n` });
  await clone.check("SL-1");
  return commit;
}

const pull = (r: Rig) => r.github.pull(5);

describe("pushing an item", () => {
  it("is refused until the checks have passed on the commit the checkout is on", async () => {
    const r = await rig();
    await r.main.start("SL-1");
    const first = r.main.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });

    const unchecked = await r.main.push("SL-1", { evidence: EVIDENCE });

    expect(unchecked.ok).toBe(false);
    expect(unchecked.err).toBe(
      `The checks haven't passed on ${short(first)}, the commit this checkout is on. Run \`hum item check SL-1\` first.\n`,
    );

    r.main.commands["npm test"] = { passed: false, output: "FAIL\n" };
    await r.main.check("SL-1");
    expect((await r.main.push("SL-1", { evidence: EVIDENCE })).err).toContain("The checks haven't passed on");

    r.main.commands["npm test"] = { passed: true };
    await r.main.check("SL-1");
    const later = r.main.commit({ "src/lists/more.ts": "export {};\n" });
    expect((await r.main.push("SL-1", { evidence: EVIDENCE })).err).toContain(
      `The checks haven't passed on ${short(later)}`,
    );

    expect(r.github.branch("hum/SL-1")).toBeUndefined();
    expect(await r.github.as("olive").listPulls()).toEqual([]);
  });

  it("pushes the branch, opens the item's draft pull request with its evidence, and passes when CI does", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }, { name: "lint" }]);
    r.pass(30);

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result).toEqual({
      ok: true,
      out: `Pushed ${short(commit)} to hum/SL-1.
Opened the draft pull request #5.
CI passed on ${short(commit)}: 2 checks.
SL-1's draft pull request #5 is ready for its review: \`hum item review SL-1\` runs it.
`,
      err: "",
      budget: expect.stringContaining("time 30m of 4h"),
    });
    expect(r.github.branch("hum/SL-1")).toBe(commit);
    expect(pull(r)).toMatchObject({ author: "olive", state: "open", draft: true, base: "main", head: "hum/SL-1" });
    expect(pull(r).body).toBe(`<!-- hum:evidence item=SL-1 -->

## Intent

Lets a cook build a list from recipes.

## Proof

**Commit:** ${commit}

- AC-1: covered by \`npm test\`.
- AC-2: covered by \`npm test\`.

### Checks

- Tests: passed
- Lint: passed
- The guard on tests: passed
- The comment check: passed

## Deviations

None.

## Risk

**Level:** low

Touches only the list.

## AI disclosure

Built by Claude Code with opus (strong-reasoning role).

## Where to look

\`src/lists/list.ts\`.
`);
    const { item } = await r.run();
    expect(item).toMatchObject({
      pullRequest: 5,
      ci: { commit, at: "2026-12-01T09:30:00Z", result: "passing" },
      ciFixRounds: 0,
    });
    // The pull request is what says the item is under way from now on.
    expect((await r.main.start("SL-1")).out).toContain("  Pull request: #5, a draft.\n  Checks: passed on");
  });

  it("asks for the evidence on the first push, and says what it holds", async () => {
    const { r, clone } = await checked();

    const result = await clone.push("SL-1");

    expect(result.ok).toBe(false);
    expect(result.err).toContain("SL-1 has no pull request yet, and its first push carries its evidence:");
    expect(result.err).toContain("  hum item push SL-1 --evidence <file>");
    expect(result.err).toContain(
      "  ## Deviations\n  Where the work departs from the plan, and why. `None.` when it doesn't.",
    );
    expect(r.github.branch("hum/SL-1")).toBeUndefined();
  });

  it.each([
    ["names no criterion", written([]), '"## Proof" is empty.'],
    [
      "leaves a criterion out",
      written(["AC-1"]),
      '"## Proof" doesn\'t name AC-2: say what shows each criterion is met',
    ],
    [
      "has no deviations",
      EVIDENCE.replace("## Deviations\n\nNone.\n\n", ""),
      'It has no "## Deviations": write `None.`',
    ],
    ["has no risk level", EVIDENCE.replace("**Level:** low\n\n", ""), "The Risk section must start with"],
    [
      "lacks a section",
      EVIDENCE.replace("## Where to look", "## Notes"),
      'The description is missing "## Where to look"',
    ],
    ["is for another item", `<!-- hum:evidence item=SL-2 -->\n${EVIDENCE}`, "Its marker names SL-2, not SL-1."],
  ])("refuses evidence that %s, and pushes nothing", async (_, text, problem) => {
    const { r, clone } = await checked();

    const result = await clone.push("SL-1", { evidence: text });

    expect(result.ok).toBe(false);
    expect(result.err).toContain(problem);
    expect(r.github.branch("hum/SL-1")).toBeUndefined();
  });

  it("fills in what Hum knows for itself, whatever the builder wrote there", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    const boastful = EVIDENCE.replace("## Proof\n", "## Proof\n\n**Commit:** 1234567\n")
      .replace("## Deviations", "### Checks\n\n- Everything: passed\n\n## Deviations")
      .replace("## Where to look", "## AI disclosure\n\nWritten by hand.\n\n## Where to look");

    await clone.push("SL-1", { evidence: boastful });

    const parsed = parseEvidence(pull(r).body);
    expect(parsed).toMatchObject({
      ok: true,
      evidence: {
        commit,
        checks: ["Tests: passed", "Lint: passed", "The guard on tests: passed", "The comment check: passed"],
        aiDisclosure: "Built by Claude Code with opus (strong-reasoning role).",
      },
    });
    expect(pull(r).body).not.toContain("Everything: passed");
  });

  it("names a new dependency, a migration and a sensitive path under Risk, whatever level the builder gave", async () => {
    const { r, clone } = await checked({ base: { "package.json": '{ "dependencies": { "yaml": "2.0.0" } }\n' } });
    const commit = clone.commit({
      "package.json": '{ "dependencies": { "yaml": "2.0.0", "zod": "4.0.0" } }\n',
      "db/migrations/004_lists.sql": "CREATE TABLE lists (id int);\n",
      "src/auth/session.ts": "export {};\n",
    });
    await clone.check("SL-1");
    r.github.report(commit, [{ name: "test" }]);

    await clone.push("SL-1", { evidence: EVIDENCE });

    expect(pull(r).body).toContain(`## Risk

**Level:** low

Touches only the list.

### Always shown

- Migration: \`db/migrations/004_lists.sql\`.
- New dependency: \`zod\` in \`package.json\`.
- Sensitive path: \`src/auth/session.ts\`.

## AI disclosure`);
  });

  it("leaves the AI disclosure out when the project does, and says which checks the project doesn't run", async () => {
    const { r, clone, commit } = await checked({
      prepare: (cwd) =>
        rewrite(cwd, "hum/config.yaml", (text) =>
          text.replace(/^checks:\n(?: .*\n)+/m, "checks:\n  comments: false\nevidence:\n  ai_disclosure: false\n"),
        ),
    });
    r.github.report(commit, [{ name: "test" }]);

    await clone.push("SL-1", { evidence: EVIDENCE });

    expect(pull(r).body).not.toContain("AI disclosure");
    expect(pull(r).body).toContain(`### Checks

- The guard on tests: passed
- The project sets no check command in \`hum/config.yaml\`.
- The comment check is turned off in \`hum/config.yaml\`.

## Deviations`);
    // The run record names the pairing either way.
    expect((await r.run()).item.steps[0]).toMatchObject({ tool: "claude-code", model: "opus" });
  });

  it("refuses evidence that doesn't explain what the checks let stand", async () => {
    const { r, clone } = await checked();
    clone.commit({ "src/lists/add.ts": "// See AC-2.\nexport {};\n" });
    const explained = written(CRITERIA, "- `src/lists/add.ts` cites AC-2: the header is generated.");
    expect((await clone.check("SL-1", explained)).ok).toBe(true);

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(false);
    expect(result.err).toContain(
      "The evidence to push doesn't explain what the checks found.\nThe comment check found:\n",
    );
    expect(result.err).toContain("  src/lists/add.ts:1: a comment cites the acceptance criterion AC-2\n");
    expect(r.github.branch("hum/SL-1")).toBeUndefined();

    r.github.report(clone.head() ?? "", [{ name: "test" }]);
    expect((await clone.push("SL-1", { evidence: explained })).ok).toBe(true);
    expect(pull(r).body).toContain("## Deviations\n\n- `src/lists/add.ts` cites AC-2: the header is generated.\n");
  });

  it("prints CI's failures, and counts a failure that follows a fix as a CI fix round", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [
      { name: "test", conclusion: "failure", summary: "3 tests failed", url: "https://ci.example/runs/1" },
      { name: "lint" },
      { name: "build", conclusion: "cancelled" },
    ]);

    const first = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(first.ok).toBe(false);
    expect(first.out).toBe(`Pushed ${short(commit)} to hum/SL-1.
Opened the draft pull request #5.

CI failed on ${short(commit)}:
  ✗ test: 3 tests failed
    https://ci.example/runs/1
  ✗ build
  1 other check passed.
`);
    expect(first.err).toBe(`CI failed on ${short(commit)}: test, build.\n`);
    expect(first.budget).toContain("CI fix rounds 0 of 2 (2 left)");
    expect((await r.run()).item).toMatchObject({ ci: { commit, result: "failing" }, ciFixRounds: 0 });

    // Asking again about the same commit counts nothing.
    await clone.push("SL-1");
    expect((await r.run()).item.ciFixRounds).toBe(0);

    const second = await fixed(clone, 1);
    r.github.report(second, [{ name: "test", conclusion: "failure" }]);
    const again = await clone.push("SL-1");

    expect(again.ok).toBe(false);
    expect(again.err).toBe(
      `CI failed on ${short(second)}: test. It failed after a fix, which counts as a CI fix round.\n`,
    );
    expect(again.budget).toContain("CI fix rounds 1 of 2 (1 left)");

    const third = await fixed(clone, 2);
    r.github.report(third, [{ name: "test" }]);
    const passed = await clone.push("SL-1");

    expect(passed.ok).toBe(true);
    expect(passed.out).toBe(`Pushed ${short(third)} to hum/SL-1.
Updated the evidence of pull request #5.
CI passed on ${short(third)}: 1 check.
SL-1's draft pull request #5 is ready for its review: \`hum item review SL-1\` runs it.
`);
    expect((await r.run()).item).toMatchObject({ ci: { commit: third, result: "passing" }, ciFixRounds: 1 });
    expect(pull(r).body).toContain(`**Commit:** ${third}`);
  });

  it("stops the item when CI fails after a fix with no CI fix round left", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test", conclusion: "failure" }]);
    await clone.push("SL-1", { evidence: EVIDENCE });
    for (const n of [1, 2, 3]) {
      r.github.report(await fixed(clone, n), [{ name: "test", conclusion: "failure" }]);
      if (n < 3) await clone.push("SL-1");
    }

    const result = await clone.push("SL-1");

    expect(result.ok).toBe(false);
    expect(result.out).toContain("CI failed on");
    expect(result.err).toContain("SL-1 reached its limit of 2 CI fix rounds. It is blocked");
    expect((await r.run()).item).toMatchObject({ outcome: "blocked", ciFixRounds: 2 });
    expect(r.labels("SL-1")).toContain("hum:blocked");
  });

  it("waits while CI runs, and answers as soon as it has finished", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test", completed: false }]);
    const before = r.now().getTime();
    let asked = 0;
    r.whileWaiting(() => {
      if (++asked === 3) r.github.report(commit, [{ name: "test" }]);
    });

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(true);
    expect(result.out).toContain(`CI passed on ${short(commit)}: 1 check.`);
    expect(r.now().getTime() - before).toBe(30_000);
  });

  it("says so when CI is still running after the wait, and goes on waiting when asked again", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test", completed: false }, { name: "lint" }]);
    const before = r.now().getTime();

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(false);
    expect(result.out).toBe(`Pushed ${short(commit)} to hum/SL-1.\nOpened the draft pull request #5.\n`);
    expect(result.err).toBe(
      `CI is still running on ${short(commit)}: 1 of 2 checks finished. Run \`hum item push SL-1\` again to go on waiting: it pushes nothing new.\n`,
    );
    expect(r.now().getTime() - before).toBe(90_000);
    expect((await r.run()).item).toMatchObject({ pullRequest: 5 });
    expect((await r.run()).item.ci).toBeUndefined();

    const writes = r.github.writes;
    r.github.report(commit, [{ name: "test" }, { name: "lint" }]);
    const again = await clone.push("SL-1");

    expect(again.ok).toBe(true);
    expect(again.out).toBe(
      `Pushed ${short(commit)} to hum/SL-1.\nCI passed on ${short(commit)}: 2 checks.\nSL-1's draft pull request #5 is ready for its review: \`hum item review SL-1\` runs it.\n`,
    );
    // Only the run's report: the description is the same, so it isn't written again.
    expect(r.github.writes - writes).toBe(1);
  });

  it("takes a wait of its own, and never one longer than the run time left", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test", completed: false }]);
    let before = r.now().getTime();

    await clone.push("SL-1", { evidence: EVIDENCE, waitMs: 5 * 60_000 });
    expect(r.now().getTime() - before).toBe(5 * 60_000);

    before = r.now().getTime();
    await clone.push("SL-1", { waitMs: 0 });
    expect(r.now().getTime() - before).toBe(0);

    r.pass(4 * 60 - 5 - 1);
    before = r.now().getTime();
    await clone.push("SL-1", { waitMs: 60 * 60_000 });
    expect(r.now().getTime() - before).toBe(60_000);
  });

  it("tells a project with no CI so, and passes the step", async () => {
    const { r, clone, commit } = await checked();
    const before = r.now().getTime();

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(true);
    expect(result.out).toBe(`Pushed ${short(commit)} to hum/SL-1.
Opened the draft pull request #5.
No CI reported on ${short(commit)} within a minute of the push: this project has none, and this step passes without it.
SL-1's draft pull request #5 is ready for its review: \`hum item review SL-1\` runs it.
`);
    expect(r.now().getTime() - before).toBe(60_000);
    expect((await r.run()).item.ci).toMatchObject({ commit, result: "absent" });
  });

  it("doesn't take CI that is slow to start for no CI", async () => {
    const { r, clone, commit } = await checked();
    let asked = 0;
    r.whileWaiting(() => {
      if (++asked === 4) r.github.report(commit, [{ name: "test", completed: false }]);
      if (asked === 6) r.github.report(commit, [{ name: "test", conclusion: "failure" }]);
    });

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(false);
    expect(result.err).toBe(`CI failed on ${short(commit)}: test.\n`);
  });

  it("says CI hasn't reported yet when the wait is shorter than a project without CI needs", async () => {
    const { r, clone, commit } = await checked();

    const result = await clone.push("SL-1", { evidence: EVIDENCE, waitMs: 20_000 });

    expect(result.ok).toBe(false);
    expect(result.err).toBe(
      `No CI has reported on ${short(commit)} yet. Run \`hum item push SL-1\` again to go on waiting: it pushes nothing new.\n`,
    );
    expect((await r.run()).item.ci).toBeUndefined();
  });

  it("keeps what a person added to the description, and the builder's part when no evidence is passed again", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    await clone.push("SL-1", { evidence: EVIDENCE });
    const edited = pull(r)
      .body.replace(
        "Touches only the list.",
        "Touches only the list.\n\nOlive: and the units table, see the migration.",
      )
      .concat("\n## Release notes\n\nLists can be built from recipes.\n");
    await r.github.as("olive").updatePull(5, { body: edited });

    const second = await fixed(clone, 1);
    r.github.report(second, [{ name: "test" }]);
    const result = await clone.push("SL-1");

    expect(result.ok).toBe(true);
    expect(pull(r).body).toBe(edited.replace(commit, second));

    const third = await fixed(clone, 2);
    r.github.report(third, [{ name: "test" }]);
    await clone.push("SL-1", { evidence: written(CRITERIA).replace("Lets a cook", "Lets any cook") });

    expect(pull(r).body).toContain("## Intent\n\nLets any cook build a list from recipes.\n");
    expect(pull(r).body).toContain("## Release notes\n\nLists can be built from recipes.\n");
    expect(pull(r).body).not.toContain("Olive: and the units table");
  });

  it("asks for the evidence again when the description can no longer be read as the item's", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    await clone.push("SL-1", { evidence: EVIDENCE });
    await r.github.as("olive").updatePull(5, { body: pull(r).body.replace("- AC-2: covered by `npm test`.\n", "") });

    r.github.report(await fixed(clone, 1), [{ name: "test" }]);
    const result = await clone.push("SL-1");

    expect(result.ok).toBe(false);
    expect(result.err).toContain(
      "The description of pull request #5 can't be used as SL-1's evidence. Pass it again with --evidence <file>.\n",
    );
    expect(result.err).toContain('"## Proof" doesn\'t name AC-2');
  });

  it("is resumed in another clone and another tool, from the pull request and the record alone", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test", conclusion: "failure" }]);
    await clone.push("SL-1", { evidence: EVIDENCE });
    r.pass(10);

    const elsewhere = r.clone({ login: "colin", variables: { CODEX_THREAD_ID: "thr_1" } });
    writeMark(elsewhere.cache, "thr_1", { tool: "codex", model: "gpt-5.5" });
    const resumed = await elsewhere.start("SL-1");

    expect(resumed.out).toContain("  Pull request: #5, a draft.\n");
    expect(resumed.out).toContain(`  Checks: passed on ${short(commit)}.\n  CI: failed on ${short(commit)}.\n`);
    expect(resumed.out).toContain(
      "  Its evidence, as the pull request holds it\n    <!-- hum:evidence item=SL-1 -->\n",
    );
    expect(resumed.out).toContain("    - AC-1: covered by `npm test`.\n");
    expect(elsewhere.head()).toBe(commit);

    const fix = await fixed(elsewhere, 1);
    r.github.report(fix, [{ name: "test" }]);
    const result = await elsewhere.push("SL-1");

    expect(result.ok).toBe(true);
    expect(r.github.branch("hum/SL-1")).toBe(fix);
    expect(pull(r).body).toContain(
      "Built by Claude Code with opus, then Codex CLI with gpt-5.5 (strong-reasoning role).",
    );
    expect((await r.run()).item).toMatchObject({ ciFixRounds: 0, ci: { commit: fix, result: "passing" } });
  });

  it("refuses when git does, and when the item's pull request comes from another branch", async () => {
    const { r, clone } = await checked();
    clone.pushRefuses = "! [rejected] hum/SL-1 -> hum/SL-1 (fetch first)";

    const rejected = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(rejected.err).toBe("git couldn't push hum/SL-1.\n! [rejected] hum/SL-1 -> hum/SL-1 (fetch first)\n");
    expect(await r.github.as("olive").listPulls()).toEqual([]);

    clone.pushRefuses = undefined;
    r.github.openPullRequest({
      author: "colin",
      body: "<!-- hum:evidence item=SL-1 -->",
      draft: true,
      head: "colin-list",
    });
    const other = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(other.err).toBe(
      "SL-1's pull request #5 comes from the branch colin-list, and Hum pushes SL-1 to hum/SL-1. Close that pull request, or bring its work to hum/SL-1.\n",
    );
    expect(r.github.branch("hum/SL-1")).toBeUndefined();
  });

  it("says so when the code host refuses the pull request, after the branch is pushed", async () => {
    const { r, clone, commit } = await checked();
    // Someone opened a pull request from the item's branch without the item's marker.
    r.github.push("hum/SL-1", commit);
    r.github.openPullRequest({ author: "colin", body: "By hand.", head: "hum/SL-1" });

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.ok).toBe(false);
    expect(result.err).toContain(`Pushed ${short(commit)} to hum/SL-1.\nThe code host refused the pull request: `);
    expect(result.err).toContain("A pull request already exists for hum/SL-1.");
  });

  it("notes the changes that aren't committed, which it doesn't push", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    clone.loose.push("evidence.md");

    const result = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(result.out).toMatch(/^1 file has changes that aren't committed: they aren't pushed\.\nPushed /);
  });

  it("pushes nothing for an item blocked in the control room after its checks passed", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    await r.room.setStatus(String(ISSUES["SL-1"]), { status: "blocked", reason: "The units table changes first." });
    const writes = r.github.writes;

    const blocked = await clone.push("SL-1", { evidence: EVIDENCE });

    expect(blocked.ok).toBe(false);
    expect(blocked.err).toBe(
      "SL-1 is blocked: The units table changes first. Whoever blocked it lifts the block in the control room: run `hum item start SL-1` after that.\n",
    );
    expect(r.github.writes).toBe(writes);
    expect(() => pull(r)).toThrow("404");

    expect((await clone.start("SL-1")).ok).toBe(false);
    await r.room.setStatus(String(ISSUES["SL-1"]), { status: "in-progress" });
    expect((await clone.push("SL-1", { evidence: EVIDENCE })).ok).toBe(true);
    expect(pull(r)).toMatchObject({ head: "hum/SL-1", draft: true });
  });

  it("doesn't note the evidence file it is given, unless the commit holds a file at its path", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    clone.loose.push("evidence.md");

    const spared = await clone.push("SL-1", { evidence: EVIDENCE, file: "evidence.md" });

    expect(spared.out).toMatch(/^Pushed /);

    clone.loose.length = 0;
    clone.loose.push("src/lists/list.ts");
    const tracked = await clone.push("SL-1", { evidence: EVIDENCE, file: "src/lists/list.ts" });

    expect(tracked.out).toMatch(/^1 file has changes that aren't committed: they aren't pushed\.\n/);
  });

  it("refuses an accepted item, and one whose time has run out", async () => {
    const { r, clone, commit } = await checked();
    r.github.report(commit, [{ name: "test" }]);
    await clone.push("SL-1", { evidence: EVIDENCE });
    r.pass(4 * 60);

    expect((await clone.push("SL-1")).err).toContain("SL-1 reached its limit of 4h of run time.");

    r.github.mergePullRequest(5, "colin");
    expect((await clone.push("SL-1")).err).toBe(
      "SL-1 is accepted: its pull request #5 is merged. There is nothing left to build.\n",
    );
  });
});

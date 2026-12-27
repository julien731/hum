// The trial project built the way an agent would build it, with everything real but the model and
// GitHub: real git against a local `origin`, the project's own check command, and the item's steps
// one after the other. `npm run test:tools` does the same with real agent tools on a real repository.

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { MemoryLauncher } from "../../src/agents/memory.js";
import { readSkill } from "../../src/agents/skills.js";
import { makeSyncCommand } from "../../src/cli/sync.js";
import { parseEvidence } from "../../src/formats/evidence.js";
import { openProject } from "../../src/project/project.js";
import { checkItem } from "../../src/runs/check.js";
import type { RunEnv } from "../../src/runs/env.js";
import { startItem } from "../../src/runs/item.js";
import { pushItem } from "../../src/runs/push.js";
import { qaItem } from "../../src/runs/qa.js";
import { readyItem } from "../../src/runs/ready.js";
import { DIFF_FILE, reviewItem } from "../../src/runs/review.js";
import { localWorkspace } from "../../src/runs/workspace.js";
import { machine, merge } from "../cli/checkout.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { bufferIo, repoRoot } from "../helpers.js";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "hum-trial-")));
  folders.push(folder);
  return folder;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_AUTHOR_NAME: "Olive",
      GIT_AUTHOR_EMAIL: "olive@example.com",
      GIT_COMMITTER_NAME: "Olive",
      GIT_COMMITTER_EMAIL: "olive@example.com",
    },
  }).trim();
}

const TOTALS = `import { toGrams } from "./units.js";

export function total(notes) {
  return notes.reduce((sum, note) => sum + toGrams(note.amount, note.unit), 0);
}
`;

const TOTALS_TEST = `import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/totals.js";

test("adds notes in grams and kilograms", () => {
  assert.equal(total([{ amount: 1, unit: "kg" }, { amount: 250, unit: "g" }]), 1250);
});

test("is zero for no note", () => {
  assert.equal(total([]), 0);
});

test("refuses a note in a unit it doesn't know", () => {
  assert.throws(() => total([{ amount: 1, unit: "cup" }]), /Unknown unit: cup/);
});
`;

const EVIDENCE = `## Intent

Adds up the notes of one ingredient, in grams.

## Proof

- AC-1: "adds notes in grams and kilograms" in \`test/totals.js\`.
- AC-2: "is zero for no note".
- AC-3: "refuses a note in a unit it doesn't know".

## Deviations

None.

## Risk

**Level:** low

A new function nothing calls yet.

## Where to look

\`src/totals.js\`.
`;

/** The trial project on a GitHub held in memory, with a real repository as its `origin`. */
async function trial() {
  const github = new FakeGitHub({
    repository: "example-org/pantry",
    ownerKind: "organization",
    people: { olive: "admin" },
  });
  const origin = scratch();
  git(origin, "init", "--quiet", "--bare", "--initial-branch", "main");
  const seed = scratch();
  cpSync(join(repoRoot, "test/fixtures/trial-project"), seed, { recursive: true });
  if (!readFileSync(join(seed, "hum/config.yaml"), "utf8").includes("\nroles:")) {
    appendFileSync(join(seed, "hum/config.yaml"), "roles:\n  strong-reasoning:\n    claude-code: opus\n");
  }
  git(seed, "init", "--quiet", "--initial-branch", "main");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "--message", "The pantry");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "--quiet", "origin", "main");
  merge(github, seed);

  let waited = 0;
  const clone = () => {
    const cwd = scratch();
    git(cwd, "clone", "--quiet", origin, ".");
    const real = localWorkspace(() => cwd);
    const launcher = new MemoryLauncher();
    const env: RunEnv = {
      ...machine(cwd, github).env,
      now: () => new Date(Date.now() + waited),
      variables: () => ({}),
      // GitHub learns of a push from git itself.
      workspace: () => ({
        ...real,
        push(branch) {
          real.push(branch);
          github.push(branch, git(origin, "rev-parse", branch));
        },
      }),
      async wait(ms) {
        waited += ms;
      },
      read: (file) => readFileSync(join(cwd, file), "utf8"),
      launcher: () => launcher,
      skill: (name) => readSkill(name),
    };
    const project = async () => {
      const opened = await openProject(env);
      if (!opened.ok) throw new Error(opened.message);
      return opened.project;
    };
    const given = () => ({ file: "evidence.md", text: readFileSync(join(cwd, "evidence.md"), "utf8") });
    return {
      cwd,
      env,
      launcher,
      review: async () => reviewItem(await project(), env, "PT-1"),
      qa: async () => qaItem(await project(), env, "PT-1"),
      ready: async () => readyItem(await project(), env, "PT-1"),
      start: async () => startItem(await project(), env, "PT-1"),
      check: async () => checkItem(await project(), env, "PT-1", given()),
      push: async () => pushItem(await project(), env, "PT-1", { evidence: given() }),
      write(files: Record<string, string>) {
        for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
      },
      commit(message: string) {
        git(cwd, "add", "--all", "--", "src", "test");
        git(cwd, "commit", "--quiet", "--message", message);
        return git(cwd, "rev-parse", "HEAD");
      },
    };
  };

  const first = clone();
  const io = bufferIo();
  if ((await makeSyncCommand(first.env).run([], io)) !== 0) throw new Error(io.stderr);
  return { github, origin, first, clone };
}

describe("the trial project, built with real git and its own checks", () => {
  it("goes from ready to a draft pull request with passing checks", async () => {
    const { github, origin, first } = await trial();

    const started = await first.start();
    expect(started.ok).toBe(true);
    expect(started.out).toContain("PT-1: Add up the notes of an ingredient");
    expect(git(first.cwd, "branch", "--show-current")).toBe("hum/PT-1");

    first.write({ "src/totals.js": TOTALS, "test/totals.js": TOTALS_TEST, "evidence.md": EVIDENCE });
    const head = first.commit("Add up the notes of an ingredient");

    const checked = await first.check();
    expect(checked.err).toBe("");
    expect(checked.out).toContain(
      `Checks for PT-1 on ${head.slice(0, 9)}:\n  ✓ Tests (npm test)\n  ✓ The guard on tests\n  ✓ The comment check\n`,
    );

    const pushed = await first.push();
    expect(pushed.err).toBe("");
    expect(pushed.ok).toBe(true);
    expect(git(origin, "rev-parse", "hum/PT-1")).toBe(head);

    const [pull] = await github.as("olive").listPulls();
    expect(pull).toMatchObject({ draft: true, state: "open", base: "main", head: "hum/PT-1" });
    expect(parseEvidence(pull?.body ?? "")).toMatchObject({
      ok: true,
      evidence: {
        item: "PT-1",
        commit: head,
        checks: ["Tests: passed", "The guard on tests: passed", "The comment check: passed"],
        deviations: "None.",
        risk: { level: "low" },
      },
    });
    expect(pull?.body).not.toContain("### Always shown");
  }, 60_000);

  it("fails the check for a broken build, a weakened test and a comment that cites the item", async () => {
    const { first } = await trial();
    await first.start();
    first.write({
      "src/totals.js": `// PT-1: the total, see AC-1.\n${TOTALS.replace("sum + toGrams", "sum - toGrams")}`,
      "test/totals.js": TOTALS_TEST,
      "test/units.js": readFileSync(join(first.cwd, "test/units.js"), "utf8").replace(
        'test("refuses a unit it doesn\'t know", () => {\n  assert.throws(() => toGrams(1, "cup"), /Unknown unit: cup/);\n});\n',
        "",
      ),
      "evidence.md": EVIDENCE,
    });
    const head = first.commit("A total that subtracts");

    const checked = await first.check();

    expect(checked.ok).toBe(false);
    expect(checked.err).toBe(`3 of 3 checks failed on ${head.slice(0, 9)}.\n`);
    expect(checked.out).toContain("  ✗ Tests (npm test)\n  ✗ The guard on tests\n  ✗ The comment check\n");
    expect(checked.out).toContain("Tests failed (npm test). It ended with:\n");
    expect(checked.out).toContain('  test/units.js: the test "refuses a unit it doesn\'t know" is gone\n');
    expect(checked.out).toContain("  src/totals.js:1: a comment cites the work item PT-1\n");
    expect(checked.out).toContain("  src/totals.js:1: a comment cites the acceptance criterion AC-1\n");
    expect((await first.push()).err).toContain("The checks haven't passed on");
  }, 60_000);

  it("is carried on in another clone after its first push", async () => {
    const { github, origin, first, clone } = await trial();
    await first.start();
    first.write({ "src/totals.js": TOTALS, "test/totals.js": TOTALS_TEST, "evidence.md": EVIDENCE });
    const pushedHead = first.commit("Add up the notes of an ingredient");
    await first.check();
    github.report(pushedHead, [{ name: "test", conclusion: "failure", summary: "1 test failed" }]);
    expect((await first.push()).ok).toBe(false);

    const second = clone();
    const resumed = await second.start();

    expect(resumed.ok).toBe(true);
    expect(git(second.cwd, "rev-parse", "HEAD")).toBe(pushedHead);
    expect(resumed.out).toContain(`  CI: failed on ${pushedHead.slice(0, 9)}.\n`);
    expect(resumed.out).toContain('    - AC-2: "is zero for no note".\n');

    second.write({
      "src/totals.js": TOTALS.replace(
        "export function",
        "/** The weight of every note together, in grams. */\nexport function",
      ),
      "evidence.md": EVIDENCE,
    });
    const fix = second.commit("Say what a total is");
    expect((await second.check()).ok).toBe(true);
    github.report(fix, [{ name: "test" }]);
    const pushed = await second.push();

    expect(pushed.ok).toBe(true);
    expect(pushed.out).toContain(`CI passed on ${fix.slice(0, 9)}: 1 check.`);
    expect(git(origin, "rev-parse", "hum/PT-1")).toBe(fix);
    const pulls = await github.as("olive").listPulls();
    expect(pulls).toHaveLength(1);
    expect(pulls[0]?.body).toContain(`**Commit:** ${fix}`);
  }, 60_000);

  it("is reviewed from a diff git never sees, checked by running, and handed to a person", async () => {
    const { github, first } = await trial();
    const { cwd, launcher } = first;
    const verdicts = (verdict: string) =>
      `\`\`\`json\n${JSON.stringify({
        criteria: ["AC-1", "AC-2", "AC-3"].map((id) => ({ id, verdict, evidence: `${id} holds in test/totals.js.` })),
      })}\n\`\`\``;
    await first.start();
    first.write({ "src/totals.js": TOTALS, "test/totals.js": TOTALS_TEST, "evidence.md": EVIDENCE });
    const head = first.commit("Add up the notes of an ingredient");
    await first.check();
    github.report(head, [{ name: "test" }]);
    expect((await first.push()).ok).toBe(true);
    const status = () => git(cwd, "status", "--porcelain");
    const clean = status();

    launcher.answer((request) => {
      const diff = readFileSync(join(request.cwd, DIFF_FILE), "utf8");
      expect(diff).toContain("+export function total(notes) {");
      expect(diff).toContain("test/totals.js");
      expect(status()).toBe(clean);
      return verdicts("passes");
    });
    const reviewed = await first.review();

    expect(reviewed.err).toBe("");
    expect(reviewed.out).toContain(`Review of PT-1, cycle 1, on ${head.slice(0, 9)}: passes`);
    expect(reviewed.out).toContain("  Not independent: no session reported which agent tool built the item.");
    expect(existsSync(join(cwd, DIFF_FILE))).toBe(false);
    expect(status()).toBe(clean);

    launcher.answer(
      (request) => {
        writeFileSync(join(request.cwd, "src/totals.js"), TOTALS.replace("sum + toGrams", "sum - toGrams"));
        return verdicts("passes");
      },
      (request) => {
        git(request.cwd, "commit", "--quiet", "--allow-empty", "--message", "A commit nobody asked for");
        return verdicts("passes");
      },
      (request) => {
        writeFileSync(join(request.cwd, "scratch.txt"), "1250\n");
        return verdicts("passes");
      },
    );
    const edited = await first.qa();
    git(cwd, "checkout", "--", "src/totals.js");
    const committed = await first.qa();
    git(cwd, "reset", "--quiet", "--hard", head);
    const checked = await first.qa();

    expect(edited.err).toContain("The QA pass changed files git tracks");
    expect(edited.err).toContain("\n  src/totals.js\n");
    expect(committed.err).toContain(`The QA pass moved the checkout off ${head.slice(0, 9)}`);
    expect(checked.err).toBe("");
    expect(checked.out).toContain(`QA pass of PT-1 on ${head.slice(0, 9)}: passes`);

    const handed = await first.ready();

    expect(handed.err).toBe("");
    const [pull] = await github.as("olive").listPulls();
    expect(pull).toMatchObject({ draft: false, state: "open" });
    expect(pull?.body).toContain(`## Review\n\n**Commit:** ${head}\n`);
    expect(pull?.body).toContain("| AC-3 | passes | passes |");
  }, 60_000);
});

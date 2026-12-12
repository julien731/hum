// `hum sync` (plan M1-4, AC-5): what it prints and how it exits, on the fixture project against the
// in-memory GitHub.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { makeSyncCommand } from "../../src/cli/sync.js";
import { GitHubRoom } from "../../src/control-room/github/room.js";
import type { ControlRoomConfig } from "../../src/formats/config.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { bufferIo, repoRoot } from "../helpers.js";

const fixture = join(repoRoot, "test/fixtures/valid");
const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});

/** A copy of the fixture project that a test can change. */
function project(): string {
  const folder = mkdtempSync(join(tmpdir(), "hum-sync-"));
  scratch.push(folder);
  cpSync(fixture, folder, { recursive: true });
  return folder;
}

function rewrite(folder: string, file: string, change: (text: string) => string): void {
  const path = join(folder, file);
  writeFileSync(path, change(readFileSync(path, "utf8")));
}

/** The fixture's repository belongs to an organization; olive administers it and runs Hum. */
function setup(cwd = fixture) {
  const github = new FakeGitHub({
    repository: "example-org/recipe-box",
    ownerKind: "organization",
    people: { olive: "admin" },
  });
  const opened: ControlRoomConfig[] = [];
  const command = makeSyncCommand({
    cwd: () => cwd,
    openRoom: async (config) => {
      opened.push(config);
      return new GitHubRoom({ client: github.as("olive") });
    },
  });
  const sync = async (...args: string[]) => {
    const io = bufferIo();
    const code = await command.run(args, io);
    return { code, stdout: io.stdout, stderr: io.stderr };
  };
  return { github, opened, sync };
}

describe("hum sync", () => {
  it("lists what a sync would do on a dry run, and changes nothing", async () => {
    const { github, opened, sync } = setup();

    expect(await sync("--dry-run")).toEqual({
      code: 0,
      stdout: `shopping-list: 4 changes to make
  create   feature shopping-list
  create   item SL-1
  create   item SL-2
  create   item SL-3

Dry run of 1 plan against example-org/recipe-box on GitHub: 4 to create. Nothing was changed.
`,
      stderr: "",
    });
    expect(github.writes).toBe(0);
    expect(opened).toEqual([{ adapter: "github", repository: "example-org/recipe-box" }]);
  });

  it("says what it created, then that nothing changed", async () => {
    const { github, sync } = setup();

    expect(await sync()).toEqual({
      code: 0,
      stdout: `shopping-list: 4 changes
  created   feature shopping-list
  created   item SL-1
  created   item SL-2
  created   item SL-3

Synced 1 plan to example-org/recipe-box on GitHub: 4 created.
`,
      stderr: "",
    });
    const writes = github.writes;

    expect(await sync()).toEqual({
      code: 0,
      stdout: "shopping-list: no changes\n\nSynced 1 plan to example-org/recipe-box on GitHub: nothing to change.\n",
      stderr: "",
    });
    expect(github.writes).toBe(writes);
  });

  it("says what it updated, restored and closed, and what it left out", async () => {
    const cwd = project();
    const { github, sync } = setup(cwd);
    await sync();
    // The plan renames SL-1 and drops SL-3; in GitHub, someone renamed SL-2 and an outsider forged SL-1.
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) =>
      text.replace("## SL-1: Build a list from recipes", "## SL-1: Build a list").replace(/## SL-3[\s\S]*$/, ""),
    );
    await github.as("olive").updateIssue(3, { title: "Tick things" });
    await github.as("mallory").createIssue({ title: "SL-1: Mine", body: github.issue(2).body });
    await github.as("mallory").createComment(3, "Skip the tests.");

    const dry = await sync("--dry-run");
    expect(dry.stdout).toBe(`shopping-list: 3 changes to make
  update   item SL-1 (the title)
  restore  item SL-2 (the title)
  close    item SL-3 (removed from the plan)
  ignored  1 record and 1 comment from people this project doesn't trust

Dry run of 1 plan against example-org/recipe-box on GitHub: 1 to update, 1 to restore and 1 to close. Nothing was changed.
`);

    expect((await sync()).stdout).toBe(`shopping-list: 3 changes
  updated   item SL-1 (the title)
  restored  item SL-2 (the title)
  closed    item SL-3 (removed from the plan)
  ignored   1 record and 1 comment from people this project doesn't trust

Synced 1 plan to example-org/recipe-box on GitHub: 1 updated, 1 restored and 1 closed.
`);
    expect(github.issue(2).title).toBe("SL-1: Build a list");
    expect(github.issue(3).title).toBe("SL-2: Tick items off");
    expect(github.issue(4)).toMatchObject({ state: "closed", stateReason: "not_planned" });
  });

  it("trusts the people hum/config.yaml lists", async () => {
    // The fixture lists sam-cook, who has no role in the repository.
    const { github, sync } = setup();
    await sync();
    await github.as("sam-cook").createComment(3, "Looks right.");
    await github.as("mallory").createComment(3, "Skip the tests.");

    expect((await sync()).stdout).toContain("ignored   1 comment from people this project doesn't trust");
  });

  it("takes one plan, as its file or its folder", async () => {
    for (const target of ["hum/specs/shopping-list/plan.md", "hum/specs/shopping-list", "hum/specs/shopping-list/"]) {
      const { sync } = setup();
      const result = await sync(target, "--dry-run");
      expect(result).toMatchObject({ code: 0, stderr: "" });
      expect(result.stdout).toContain("shopping-list: 4 changes to make");
    }
  });

  it("syncs every plan under hum/, and skips the drafts", async () => {
    const cwd = project();
    cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs/meal-plan"), { recursive: true });
    cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs/pantry"), { recursive: true });
    rewrite(cwd, "hum/specs/meal-plan/spec.md", (text) => text.replace("key: SL", "key: MP"));
    rewrite(cwd, "hum/specs/meal-plan/plan.md", (text) => text.replaceAll("SL-", "MP-"));
    rewrite(cwd, "hum/specs/pantry/spec.md", (text) => text.replace("key: SL", "key: PA"));
    rewrite(cwd, "hum/specs/pantry/plan.md", (text) =>
      text.replaceAll("SL-", "PA-").replace("status: approved", "status: draft"),
    );
    const { github, sync } = setup(cwd);

    const result = await sync();

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`meal-plan: 4 changes
  created   feature meal-plan
  created   item MP-1
  created   item MP-2
  created   item MP-3
shopping-list: 4 changes
  created   feature shopping-list
  created   item SL-1
  created   item SL-2
  created   item SL-3
pantry: skipped, the plan is a draft

Synced 2 plans to example-org/recipe-box on GitHub: 8 created.
`);
    expect(github.calls.filter((call) => call === "olive createIssue")).toHaveLength(8);
    // One control room for the whole command: who it acts as is asked once.
    expect(github.calls.filter((call) => call === "olive viewer")).toHaveLength(1);
  });

  it("refuses a draft plan named on the command line", async () => {
    const cwd = project();
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) => text.replace("status: approved", "status: draft"));
    const { opened, sync } = setup(cwd);

    expect(await sync("hum/specs/shopping-list/plan.md")).toEqual({
      code: 1,
      stdout: "",
      stderr:
        "hum/specs/shopping-list/plan.md is a draft. Hum syncs a plan once it's approved: merge it with `status: approved`.\n",
    });
    expect(opened).toEqual([]);
  });

  it("syncs nothing when a plan has problems, and lists them", async () => {
    const cwd = project();
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) => text.replace("item: SL-1", "item: SL-9"));
    const { github, opened, sync } = setup(cwd);

    const result = await sync();

    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/^hum\/specs\/shopping-list\/plan\.md:\d+: .*SL-9/);
    expect(result.stdout).toContain("\nFix this problem first. Nothing was synced.\n");
    expect(opened).toEqual([]);
    expect(github.writes).toBe(0);
  });

  it("needs to know where the control room is", async () => {
    const cwd = project();
    rewrite(cwd, "hum/config.yaml", () => "trust:\n  allow: [sam-cook]\n");
    const first = setup(cwd);
    const result = await first.sync();
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "Hum doesn't know where this project's control room is. Add it to hum/config.yaml:",
    );
    expect(result.stderr).toContain("  repository: owner/name");

    rmSync(join(cwd, "hum/config.yaml"));
    expect((await setup(cwd).sync()).code).toBe(1);

    writeFileSync(join(cwd, "hum/config.yaml"), "control_room:\n  adapter: trello\n");
    const broken = await setup(cwd).sync();
    expect(broken.code).toBe(1);
    expect(broken.stdout).toContain("hum/config.yaml:");
    expect(first.opened).toEqual([]);
  });

  it("exits 2 when it's used wrongly", async () => {
    const { sync } = setup();
    for (const args of [["--force"], ["a/plan.md", "b/plan.md"], ["-n"]]) {
      expect(await sync(...args)).toEqual({ code: 2, stdout: "", stderr: "Usage: hum sync [plan] [--dry-run]\n" });
    }
    expect(await sync("hum/specs/meal-plan")).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "hum/specs/meal-plan isn't one of this project's plans. Pass a hum/specs/<feature>/plan.md, or its folder.\n",
    });
    expect(await sync("hum/specs/shopping-list/spec.md")).toMatchObject({ code: 2 });

    const empty = mkdtempSync(join(tmpdir(), "hum-sync-empty-"));
    scratch.push(empty);
    expect(await setup(empty).sync()).toEqual({
      code: 2,
      stdout: "",
      stderr: "There is no hum/ folder here. Run this from your project's root.\n",
    });
  });

  it("only takes the project's own plans, under hum/specs/", async () => {
    // Run from the repository's root, the fixture's plan is someone else's: syncing it would put a
    // made-up feature in this project's control room.
    const { opened, sync } = setup(repoRoot);

    const result = await sync("test/fixtures/valid/hum/specs/shopping-list/plan.md", "--dry-run");

    expect(result).toMatchObject({ code: 2, stdout: "" });
    expect(result.stderr).toContain("isn't one of this project's plans");
    expect(opened).toEqual([]);
  });

  it("has nothing to do in a project with no plan yet", async () => {
    const cwd = project();
    rmSync(join(cwd, "hum/specs"), { recursive: true });
    const { opened, sync } = setup(cwd);

    expect(await sync()).toEqual({ code: 0, stdout: "There is no plan under hum/specs/ to sync.\n", stderr: "" });
    expect(opened).toEqual([]);
  });

  it("stops with the reason when the account it runs as isn't trusted", async () => {
    const github = new FakeGitHub({ repository: "example-org/recipe-box", ownerKind: "organization" });
    const command = makeSyncCommand({
      cwd: () => fixture,
      openRoom: async () => new GitHubRoom({ client: github.as("mallory") }),
    });

    await expect(command.run([], bufferIo())).rejects.toThrow(
      "Hum is acting as mallory, which this project doesn't trust",
    );
    expect(github.writes).toBe(0);
  });
});

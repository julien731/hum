import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeSyncCommand } from "../../src/cli/sync.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { bufferIo, repoRoot } from "../helpers.js";
import { documents, fixture, machine, merge, project, rewrite, scratch } from "./checkout.js";

/**
 * The fixture's repository belongs to an organization; olive administers it and runs Hum. The
 * settings and every spec and plan the project has when this is called are merged, so approved.
 */
function setup(cwd = fixture) {
  const github = new FakeGitHub({
    repository: "example-org/recipe-box",
    ownerKind: "organization",
    people: { olive: "admin" },
  });
  merge(github, cwd);
  const { env, opened } = machine(cwd, github);
  const command = makeSyncCommand(env);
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
    expect(opened).toEqual(["example-org/recipe-box"]);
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

  it("closes the record of an item whose pull request is merged, and the feature's once every item is", async () => {
    const { github, sync } = setup();
    await sync();
    const marker = (item: string) => `<!-- hum:evidence item=${item} -->`;
    const first = github.openPullRequest({ body: marker("SL-1") });
    const open = github.openPullRequest({ body: marker("SL-2") });
    // Neither counts: one was opened by an outsider, the other merged into another branch.
    github.mergePullRequest(github.openPullRequest({ author: "mallory", body: marker("SL-3") }), "mallory");
    github.mergePullRequest(github.openPullRequest({ body: marker("SL-3"), base: "feat/units" }), "olive");
    github.mergePullRequest(first, "olive");

    const dry = await sync("--dry-run");
    expect(dry.stdout).toBe(`shopping-list: 1 change to make
  close    item SL-1 (its pull request is merged)

Dry run of 1 plan against example-org/recipe-box on GitHub: 1 to close. Nothing was changed.
`);
    expect(github.issue(2).state).toBe("open");

    expect((await sync()).stdout).toContain("  closed    item SL-1 (its pull request is merged)\n");
    expect(github.issue(2)).toMatchObject({ state: "closed", stateReason: "completed" });
    expect(github.issue(1).state).toBe("open");
    const writes = github.writes;
    expect((await sync()).stdout).toContain("shopping-list: no changes");
    expect(github.writes).toBe(writes);

    github.mergePullRequest(open, "olive");
    github.mergePullRequest(github.openPullRequest({ body: marker("SL-3") }), "olive");
    expect((await sync()).stdout).toBe(`shopping-list: 3 changes
  closed    item SL-2 (its pull request is merged)
  closed    item SL-3 (its pull request is merged)
  closed    feature shopping-list (every item's pull request is merged)

Synced 1 plan to example-org/recipe-box on GitHub: 3 closed.
`);
    expect([1, 3, 4].map((number) => github.issue(number).stateReason)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    const after = github.writes;
    expect((await sync()).stdout).toContain("shopping-list: no changes");
    expect(github.writes).toBe(after);
  });

  it("says what it updated, restored and closed, and what it left out", async () => {
    const cwd = project();
    const { github, sync } = setup(cwd);
    await sync();
    // The plan renames SL-1 and drops SL-3; in GitHub, someone renamed SL-2 and an outsider forged SL-1.
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) =>
      text.replace("## SL-1: Build a list from recipes", "## SL-1: Build a list").replace(/## SL-3[\s\S]*$/, ""),
    );
    merge(github, cwd);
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

  it("counts the labels it left out", async () => {
    const { github, sync } = setup();
    await sync();
    // The triage role can label an issue, but not write to the repository.
    github.grant("mallory", "triage");
    await github.as("mallory").addLabels(3, ["hum:hold", "hum:blocked"]);

    expect((await sync()).stdout).toContain("ignored   2 labels from people this project doesn't trust");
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

  it("lists the drafts, then the plans that aren't approved, after the ones it synced", async () => {
    const cwd = project();
    const { github, sync } = setup(cwd);
    for (const [name, key] of [
      ["apples", "AP"],
      ["breads", "BR"],
    ] as const) {
      cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs", name), { recursive: true });
      rewrite(cwd, `hum/specs/${name}/spec.md`, (text) => text.replace("key: SL", `key: ${key}`));
      rewrite(cwd, `hum/specs/${name}/plan.md`, (text) => text.replaceAll("SL-", `${key}-`));
    }
    rewrite(cwd, "hum/specs/breads/plan.md", (text) => text.replace("status: approved", "status: draft"));

    expect(await sync("--dry-run")).toEqual({
      code: 0,
      stdout: `shopping-list: 4 changes to make
  create   feature shopping-list
  create   item SL-1
  create   item SL-2
  create   item SL-3
breads: skipped, the plan is a draft
apples: skipped, hum/specs/apples/spec.md isn't approved: it isn't on the default branch yet
Hum syncs what was merged: a spec and its plan are approved by the pull request that merges them.

Dry run of 1 plan against example-org/recipe-box on GitHub: 4 to create. Nothing was changed.
`,
      stderr: "",
    });
    expect(github.writes).toBe(0);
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

  describe("only syncs what was approved by a merge", () => {
    const plan = "hum/specs/shopping-list/plan.md";
    const spec = "hum/specs/shopping-list/spec.md";
    const rule = "Hum syncs what was merged: a spec and its plan are approved by the pull request that merges them.";

    /** A project whose plan, on disk, drops SL-3: the change that would close its record. */
    function edited() {
      const cwd = project();
      const made = setup(cwd);
      rewrite(cwd, plan, (text) => text.replace(/## SL-3[\s\S]*$/, ""));
      return { cwd, ...made };
    }

    it("leaves the control room alone when the plan on disk isn't the merged one", async () => {
      const { github, sync } = edited();

      expect(await sync()).toEqual({
        code: 0,
        stdout: `shopping-list: skipped, ${plan} isn't approved: it differs from the version on main\n${rule}\n\nSynced 0 plans to example-org/recipe-box on GitHub: nothing to change.\n`,
        stderr: "",
      });
      expect(await sync(plan)).toEqual({
        code: 1,
        stdout: "",
        stderr: `${plan} isn't approved: it differs from the version on main. ${rule}\n`,
      });
      expect((await sync("--dry-run")).stdout).toContain("it differs from the version on main");
      expect(github.writes).toBe(0);
    });

    it("syncs the change once it is merged", async () => {
      const { cwd, github, sync } = edited();
      merge(github, cwd);
      expect((await sync()).stdout).toContain("created   item SL-2");
      expect((await sync()).stdout).not.toContain("SL-3");
    });

    it("refuses a plan or a spec that isn't on the default branch yet", async () => {
      const cwd = project();
      const { github, sync } = setup(cwd);
      cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs/meal-plan"), { recursive: true });
      rewrite(cwd, "hum/specs/meal-plan/spec.md", (text) => text.replace("key: SL", "key: MP"));
      rewrite(cwd, "hum/specs/meal-plan/plan.md", (text) => text.replaceAll("SL-", "MP-"));

      const result = await sync();

      expect(result.stdout).toContain(
        "meal-plan: skipped, hum/specs/meal-plan/spec.md isn't approved: it isn't on the default branch yet\n",
      );
      // The other plan is synced all the same.
      expect(result.stdout).toContain("Synced 1 plan to example-org/recipe-box on GitHub: 4 created.");

      // With the spec merged, the plan is what is missing.
      merge(github, cwd, ["hum/specs/meal-plan/spec.md"]);
      expect((await sync("hum/specs/meal-plan")).stderr).toContain(
        "hum/specs/meal-plan/plan.md isn't approved: it isn't on the default branch yet.",
      );
    });

    it("refuses a plan whose spec was changed on disk", async () => {
      const cwd = project();
      const { github, sync } = setup(cwd);
      rewrite(cwd, spec, (text) => `${text}\nOne more line.\n`);

      expect((await sync(plan)).stderr).toContain(`${spec} isn't approved: it differs from the version on main.`);
      expect(github.writes).toBe(0);
    });

    it("names the spec when the plan was changed too, and doesn't ask GitHub about the plan", async () => {
      const cwd = project();
      const { github, sync } = setup(cwd);
      for (const file of [spec, plan]) rewrite(cwd, file, (text) => `${text}\nOne more line.\n`);

      expect(await sync(plan)).toEqual({
        code: 1,
        stdout: "",
        stderr: `${spec} isn't approved: it differs from the version on main. ${rule}\n`,
      });
      // The settings, then the spec.
      expect(github.calls.filter((call) => call === "olive publishedFile")).toHaveLength(2);
    });

    it("refuses a plan pushed to the default branch without a pull request", async () => {
      const { github, sync } = setup();
      merge(github, fixture, [plan], { author: "olive" });

      expect((await sync(plan)).stderr).toContain(`${plan} isn't approved: olive changed it without a pull request.`);
      expect(github.writes).toBe(0);
    });

    it("refuses a plan merged by someone the project doesn't trust, and takes one merged by a listed person", async () => {
      const { github, sync } = setup();
      merge(github, fixture, [plan], { author: "olive", mergedBy: "mallory" });
      expect((await sync(plan)).stderr).toContain(
        `${plan} isn't approved: its last change was merged by mallory, who isn't trusted.`,
      );
      expect(github.writes).toBe(0);

      // The fixture's config lists sam-cook, who has no role in the repository.
      merge(github, fixture, [plan], { author: "mallory", mergedBy: "sam-cook" });
      expect(await sync(plan)).toMatchObject({ code: 0, stderr: "" });
    });

    it("doesn't mind line endings that git changed on checkout", async () => {
      const cwd = project();
      const { sync } = setup(cwd);
      rewrite(cwd, plan, (text) => text.replace(/\n/g, "\r\n"));

      expect(await sync(plan, "--dry-run")).toMatchObject({ code: 0, stderr: "" });
    });

    it("asks for the files where they are in the repository", async () => {
      const github = new FakeGitHub({ repository: "example-org/recipe-box", ownerKind: "organization" });
      github.grant("olive", "admin");
      for (const file of documents(fixture)) {
        github.publish(`apps/recipes/${file}`, readFileSync(join(fixture, file), "utf8"), {
          author: "olive",
          mergedBy: "olive",
        });
      }
      const command = makeSyncCommand(machine(fixture, github, "olive", "apps/recipes/").env);
      const io = bufferIo();

      expect(await command.run(["--dry-run"], io)).toBe(0);
      expect(io.stdout).toContain("shopping-list: 4 changes to make");
    });
  });

  describe("takes its settings from the default branch", () => {
    const differs =
      "hum/config.yaml differs from the version on main. Hum only uses the settings the default branch holds, so that a change to them takes effect once someone with write access has put it there: commit your change to main first, then run this again.\n";

    it("refuses settings changed on disk, on a dry run too, before reading the control room", async () => {
      const cwd = project();
      const { github, sync } = setup(cwd);
      // An outsider added to the people Hum listens to, on a branch.
      rewrite(cwd, "hum/config.yaml", (text) => text.replace("allow: [sam-cook]", "allow: [sam-cook, mallory]"));

      for (const args of [[], ["--dry-run"], ["hum/specs/shopping-list"], ["hum/specs/shopping-list", "--dry-run"]]) {
        expect(await sync(...args)).toEqual({ code: 1, stdout: "", stderr: differs });
      }
      // No issue, label, comment or permission was read, and nothing was written.
      expect(new Set(github.calls)).toEqual(new Set(["olive publishedFile"]));
      expect(github.writes).toBe(0);
    });

    it("syncs once the settings are on the default branch, pushed or merged", async () => {
      const cwd = project();
      const { github, sync } = setup(cwd);
      rewrite(cwd, "hum/config.yaml", (text) => text.replace("allow: [sam-cook]", "allow: [sam-cook, colin]"));
      expect((await sync("--dry-run")).code).toBe(1);

      merge(github, cwd, ["hum/config.yaml"], { author: "olive" });
      expect(await sync("--dry-run")).toMatchObject({ code: 0, stderr: "" });
    });

    it("refuses settings that aren't on the default branch yet", async () => {
      const github = new FakeGitHub({
        repository: "example-org/recipe-box",
        ownerKind: "organization",
        people: { olive: "admin" },
      });
      merge(
        github,
        fixture,
        documents(fixture).filter((file) => file !== "hum/config.yaml"),
      );
      const command = makeSyncCommand(machine(fixture, github).env);
      const io = bufferIo();

      expect(await command.run(["--dry-run"], io)).toBe(1);
      expect(io.stderr).toContain("hum/config.yaml isn't on the default branch yet.");
      expect(github.calls).toEqual(["olive publishedFile"]);
    });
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

  it("syncs no plan at all when one of them has problems", async () => {
    const cwd = project();
    cpSync(join(cwd, "hum/specs/shopping-list"), join(cwd, "hum/specs/week-menu"), { recursive: true });
    rewrite(cwd, "hum/specs/week-menu/spec.md", (text) => text.replace("key: SL", "key: WM"));
    rewrite(cwd, "hum/specs/week-menu/plan.md", (text) =>
      text.replaceAll("SL-", "WM-").replace("item: WM-1", "item: WM-9"),
    );
    const { opened, sync } = setup(cwd);

    const result = await sync();

    expect(result).toMatchObject({ code: 1, stderr: "" });
    expect(result.stdout).toMatch(/^hum\/specs\/week-menu\/plan\.md:\d+: .*WM-9/);
    expect(opened).toEqual([]);
  });

  it("reads every plan before it opens the project", async () => {
    const cwd = project();
    const github = new FakeGitHub({
      repository: "example-org/recipe-box",
      ownerKind: "organization",
      people: { olive: "admin" },
    });
    merge(github, cwd);
    const { env } = machine(cwd, github);
    const command = makeSyncCommand({
      ...env,
      github: (repository) => {
        rewrite(cwd, "hum/specs/shopping-list/plan.md", () => "Changed while the project opens.\n");
        return env.github(repository);
      },
    });
    const io = bufferIo();

    expect(await command.run(["--dry-run"], io)).toBe(0);
    expect(io.stdout).toContain("shopping-list: 4 changes to make");
  });

  it("lists the problems of the settings before those of the plans", async () => {
    const cwd = project();
    writeFileSync(join(cwd, "hum/config.yaml"), "control_room:\n  adapter: trello\n");
    rewrite(cwd, "hum/specs/shopping-list/plan.md", (text) => text.replace("item: SL-1", "item: SL-9"));

    const result = await setup(cwd).sync();

    expect(result).toMatchObject({ code: 1, stderr: "" });
    expect(result.stdout).toMatch(/^hum\/config\.yaml:[\s\S]*\nhum\/specs\/shopping-list\/plan\.md:/);
    expect(result.stdout).toContain("\nFix these problems first. Nothing was synced.\n");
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

    // Only the settings were read, to check them against the default branch.
    expect(first.github.calls).toEqual(["olive publishedFile"]);

    rmSync(join(cwd, "hum/config.yaml"));
    const none = setup(cwd);
    expect(await none.sync()).toMatchObject({ code: 1, stderr: expect.stringContaining("Hum doesn't know") });
    expect(none.github.calls).toEqual(["olive publishedFile"]);

    writeFileSync(join(cwd, "hum/config.yaml"), "control_room:\n  adapter: trello\n");
    const invalid = setup(cwd);
    const broken = await invalid.sync();
    expect(broken.code).toBe(1);
    expect(broken.stdout).toContain("hum/config.yaml:");
    expect(invalid.opened).toEqual([]);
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
    merge(github, fixture);
    const command = makeSyncCommand(machine(fixture, github, "mallory").env);

    await expect(command.run([], bufferIo())).rejects.toThrow(
      "Hum is acting as mallory, which this project doesn't trust",
    );
    expect(github.writes).toBe(0);
  });
});

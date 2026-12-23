// Against real git, in scratch repositories: what `hum item start` relies on to put a checkout on an
// item's branch, and where the cache goes.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { branchIn, gitDir, localWorkspace } from "../../src/runs/workspace.js";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "hum-git-")));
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

/** A repository on `main` with one commit. */
function repository(): string {
  const folder = scratch();
  git(folder, "init", "--quiet", "--initial-branch", "main");
  writeFileSync(join(folder, "README.md"), "# Recipe box\n");
  git(folder, "add", ".");
  git(folder, "commit", "--quiet", "--message", "Start");
  return folder;
}

const workspace = (folder: string) => localWorkspace(() => folder);

describe("the checkout an item is built in", () => {
  it("knows its branch and keeps the cache in its git folder", () => {
    const folder = repository();
    expect(workspace(folder).branch()).toBe("main");
    expect(workspace(folder).cacheDir()).toBe(join(folder, ".git", "hum"));
    expect(gitDir(folder)).toBe(join(folder, ".git"));
  });

  it("answers the same from a folder inside the checkout", () => {
    const folder = repository();
    mkdirSync(join(folder, "src/lists"), { recursive: true });
    expect(workspace(join(folder, "src/lists")).branch()).toBe("main");
    expect(workspace(join(folder, "src/lists")).cacheDir()).toBe(join(folder, ".git", "hum"));
  });

  it("has no branch and no cache outside a repository", () => {
    const folder = scratch();
    expect(workspace(folder).branch()).toBeUndefined();
    expect(workspace(folder).cacheDir()).toBeUndefined();
    expect(gitDir(folder)).toBeUndefined();
    expect(branchIn(join(folder, "nowhere"))).toBeUndefined();
  });

  it("has no branch on a detached HEAD", () => {
    const folder = repository();
    git(folder, "switch", "--quiet", "--detach");
    expect(workspace(folder).branch()).toBeUndefined();
    expect(workspace(folder).cacheDir()).toBe(join(folder, ".git", "hum"));
  });

  it("creates an item's branch from where the checkout stands, then finds it there", () => {
    const folder = repository();
    const here = workspace(folder);

    expect(here.switchTo("hum/SL-2")).toBe("created");
    expect(here.branch()).toBe("hum/SL-2");
    expect(git(folder, "rev-parse", "hum/SL-2")).toBe(git(folder, "rev-parse", "main"));
    expect(here.switchTo("hum/SL-2")).toBe("already");

    git(folder, "switch", "--quiet", "main");
    expect(here.switchTo("hum/SL-2")).toBe("switched");
    expect(here.branch()).toBe("hum/SL-2");
  });

  it("takes the branch another clone pushed, with its commits", () => {
    const origin = repository();
    const first = scratch();
    const second = scratch();
    git(first, "clone", "--quiet", origin, ".");
    git(second, "clone", "--quiet", origin, ".");

    expect(workspace(first).switchTo("hum/SL-2")).toBe("created");
    writeFileSync(join(first, "list.txt"), "flour\n");
    git(first, "add", ".");
    git(first, "commit", "--quiet", "--message", "Tick items off");
    git(first, "push", "--quiet", "origin", "hum/SL-2");

    expect(workspace(second).switchTo("hum/SL-2")).toBe("switched");
    expect(workspace(second).branch()).toBe("hum/SL-2");
    expect(existsSync(join(second, "list.txt"))).toBe(true);
    expect(git(second, "rev-parse", "--abbrev-ref", "hum/SL-2@{upstream}")).toBe("origin/hum/SL-2");
  });

  it("gives a worktree a cache of its own", () => {
    const folder = repository();
    const tree = join(scratch(), "tree");
    git(folder, "worktree", "add", "--quiet", "-b", "hum/SL-3", tree);

    expect(workspace(tree).branch()).toBe("hum/SL-3");
    expect(workspace(tree).cacheDir()).toBe(join(folder, ".git", "worktrees", "tree", "hum"));
    expect(workspace(folder).branch()).toBe("main");
  });

  it("says what git said when it refuses, and leaves the checkout where it was", () => {
    const folder = repository();
    git(folder, "switch", "--quiet", "--create", "hum/SL-2");
    writeFileSync(join(folder, "README.md"), "# Tick items off\n");
    git(folder, "commit", "--quiet", "--all", "--message", "On the branch");
    git(folder, "switch", "--quiet", "main");
    // A change on main that switching would overwrite.
    writeFileSync(join(folder, "README.md"), "# Not committed\n");

    expect(() => workspace(folder).switchTo("hum/SL-2")).toThrow(/README\.md/);
    expect(workspace(folder).branch()).toBe("main");
  });
});

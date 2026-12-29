// Against real git, in scratch repositories: what the steps of an item rely on to put a checkout on
// its branch, compare it with the default branch, run the project's checks and push.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

/** A clone of a repository whose `main` holds a few files, on the branch `hum/SL-1`. */
function cloned(files: Record<string, string | Buffer> = {}): { origin: string; folder: string } {
  const origin = repository();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(origin, path, ".."), { recursive: true });
    writeFileSync(join(origin, path), text);
  }
  git(origin, "add", ".");
  git(origin, "commit", "--quiet", "--allow-empty", "--message", "Files");
  const folder = scratch();
  git(folder, "clone", "--quiet", origin, ".");
  git(folder, "switch", "--quiet", "--create", "hum/SL-1");
  return { origin, folder };
}

function commit(folder: string, message = "Work"): string {
  git(folder, "add", "--all");
  git(folder, "commit", "--quiet", "--message", message);
  return git(folder, "rev-parse", "HEAD");
}

describe("the commit a checkout is on", () => {
  it("is known in a repository with one, and nowhere else", () => {
    const folder = repository();
    const empty = scratch();
    git(empty, "init", "--quiet");

    expect(workspace(folder).head()).toBe(git(folder, "rev-parse", "HEAD"));
    expect(workspace(empty).head()).toBeUndefined();
    expect(workspace(scratch()).head()).toBeUndefined();
  });
});

describe("the changes that aren't committed", () => {
  it("are none in a clean checkout", () => {
    expect(workspace(repository()).uncommitted()).toEqual([]);
  });

  it("are the files changed, staged, moved and new, whatever their names", () => {
    const { folder } = cloned({ "src/list.ts": "a\n", "src/old name.ts": "b\n", "src/gone.ts": "c\n" });
    writeFileSync(join(folder, "src/list.ts"), "changed\n");
    writeFileSync(join(folder, "src/staged.ts"), "new\n");
    git(folder, "add", "src/staged.ts");
    git(folder, "mv", "src/old name.ts", "src/new name.ts");
    rmSync(join(folder, "src/gone.ts"));
    mkdirSync(join(folder, "notes/deep"), { recursive: true });
    writeFileSync(join(folder, "notes/deep/été.md"), "todo\n");

    expect(workspace(folder).uncommitted().sort()).toEqual([
      "notes/deep/été.md",
      "src/gone.ts",
      "src/list.ts",
      "src/new name.ts",
      "src/staged.ts",
    ]);
  });

  it("are only the project's, from its root, when the project is a folder of the repository", () => {
    const { folder } = cloned({ "apps/web/src/list.ts": "a\n", "README.md": "# Box\n" });
    writeFileSync(join(folder, "apps/web/src/list.ts"), "changed\n");
    writeFileSync(join(folder, "apps/web/new.ts"), "new\n");
    writeFileSync(join(folder, "README.md"), "# Changed\n");

    expect(workspace(join(folder, "apps/web")).uncommitted().sort()).toEqual(["new.ts", "src/list.ts"]);
  });

  it("leave out what the project tells git to ignore", () => {
    const { folder } = cloned({ ".gitignore": "coverage/\n" });
    mkdirSync(join(folder, "coverage"));
    writeFileSync(join(folder, "coverage/index.html"), "<p>98%</p>\n");

    expect(workspace(folder).uncommitted()).toEqual([]);
  });
});

describe("the tracked files with changes that aren't committed", () => {
  it("are none in a clean checkout, or in one with only new files", () => {
    const { folder } = cloned({ "src/list.ts": "a\n" });
    expect(workspace(folder).modified()).toEqual([]);

    mkdirSync(join(folder, "notes"));
    writeFileSync(join(folder, "notes/todo.md"), "todo\n");
    writeFileSync(join(folder, "scratch.txt"), "x\n");

    expect(workspace(folder).modified()).toEqual([]);
    expect(workspace(folder).uncommitted().sort()).toEqual(["notes/todo.md", "scratch.txt"]);
  });

  it("are the files changed, staged, moved or gone", () => {
    const { folder } = cloned({ "src/list.ts": "a\n", "src/old name.ts": "b\n", "src/gone.ts": "c\n" });
    writeFileSync(join(folder, "src/list.ts"), "changed\n");
    writeFileSync(join(folder, "src/staged.ts"), "new\n");
    git(folder, "add", "src/staged.ts");
    git(folder, "mv", "src/old name.ts", "src/new name.ts");
    rmSync(join(folder, "src/gone.ts"));
    writeFileSync(join(folder, "src/loose.ts"), "not tracked\n");

    expect(workspace(folder).modified().sort()).toEqual([
      "src/gone.ts",
      "src/list.ts",
      "src/new name.ts",
      "src/staged.ts",
    ]);
  });

  it("are only the project's, from its root, when the project is a folder of the repository", () => {
    const { folder } = cloned({ "apps/web/src/list.ts": "a\n", "README.md": "# Box\n" });
    writeFileSync(join(folder, "apps/web/src/list.ts"), "changed\n");
    writeFileSync(join(folder, "README.md"), "# Changed\n");

    expect(workspace(join(folder, "apps/web")).modified()).toEqual(["src/list.ts"]);
  });
});

describe("a file lent to an agent", () => {
  const exclude = (folder: string) => readFileSync(join(folder, ".git/info/exclude"), "utf8");
  const lines = (folder: string) =>
    exclude(folder)
      .split("\n")
      .filter((line) => line === ".hum-review.diff");

  it("is at the project's root, where git neither tracks nor reports it, until it is taken back", () => {
    const { folder } = cloned({ "src/list.ts": "a\n" });
    const checkout = workspace(folder);

    const takeBack = checkout.lend(".hum-review.diff", "diff --git a/src/list.ts b/src/list.ts\n");

    expect(readFileSync(join(folder, ".hum-review.diff"), "utf8")).toBe("diff --git a/src/list.ts b/src/list.ts\n");
    expect(checkout.uncommitted()).toEqual([]);
    expect(checkout.modified()).toEqual([]);
    expect(git(folder, "status", "--porcelain")).toBe("");

    takeBack?.();

    expect(existsSync(join(folder, ".hum-review.diff"))).toBe(false);
    expect(() => takeBack?.()).not.toThrow();
  });

  it("is named once in git's own list of files to leave alone, however often it is lent", () => {
    const { folder } = cloned();
    const checkout = workspace(folder);

    checkout.lend(".hum-review.diff", "first\n")?.();
    checkout.lend(".hum-review.diff", "second\n");

    expect(lines(folder)).toHaveLength(1);
    expect(readFileSync(join(folder, ".hum-review.diff"), "utf8")).toBe("second\n");
  });

  it("replaces what a run that was interrupted left behind", () => {
    const { folder } = cloned();
    const checkout = workspace(folder);
    checkout.lend(".hum-review.diff", "first\n");

    const takeBack = checkout.lend(".hum-review.diff", "second\n");

    expect(readFileSync(join(folder, ".hum-review.diff"), "utf8")).toBe("second\n");
    expect(lines(folder)).toHaveLength(1);
    takeBack?.();
    expect(existsSync(join(folder, ".hum-review.diff"))).toBe(false);
  });

  it("leaves alone a file of that name it never lent, and git goes on reporting it", () => {
    const { folder } = cloned();
    writeFileSync(join(folder, ".hum-review.diff"), "mine\n");
    const checkout = workspace(folder);

    expect(checkout.lend(".hum-review.diff", "diff\n")).toBeUndefined();

    expect(readFileSync(join(folder, ".hum-review.diff"), "utf8")).toBe("mine\n");
    expect(lines(folder)).toHaveLength(0);
    expect(checkout.uncommitted()).toEqual([".hum-review.diff"]);
  });

  it("leaves alone a file of that name the project commits, lent before or not", () => {
    const { folder } = cloned({ ".hum-review.diff": "committed\n" });
    const checkout = workspace(folder);

    expect(checkout.lend(".hum-review.diff", "diff\n")).toBeUndefined();
    writeFileSync(join(folder, ".git/info/exclude"), ".hum-review.diff\n");
    expect(checkout.lend(".hum-review.diff", "diff\n")).toBeUndefined();

    expect(readFileSync(join(folder, ".hum-review.diff"), "utf8")).toBe("committed\n");
    expect(checkout.modified()).toEqual([]);
  });

  it("never writes through a link, lent before or not", () => {
    const { folder } = cloned();
    const target = join(scratch(), "notes.txt");
    writeFileSync(target, "notes\n");
    symlinkSync(target, join(folder, ".hum-review.diff"));
    const checkout = workspace(folder);

    expect(checkout.lend(".hum-review.diff", "diff\n")).toBeUndefined();
    writeFileSync(join(folder, ".git/info/exclude"), ".hum-review.diff\n");
    expect(checkout.lend(".hum-review.diff", "diff\n")).toBeUndefined();

    expect(readFileSync(target, "utf8")).toBe("notes\n");
    expect(lstatSync(join(folder, ".hum-review.diff")).isSymbolicLink()).toBe(true);
  });

  it("keeps what the list already holds, with or without a last line break", () => {
    const { folder } = cloned();
    writeFileSync(join(folder, ".git/info/exclude"), "*.log");

    workspace(folder).lend(".hum-review.diff", "diff\n")?.();

    expect(exclude(folder)).toBe("*.log\n.hum-review.diff\n");

    writeFileSync(join(folder, ".git/info/exclude"), "# Mine\n*.log\n");
    workspace(folder).lend(".hum-review.diff", "diff\n");

    expect(exclude(folder)).toBe("# Mine\n*.log\n.hum-review.diff\n");
  });

  it("starts the list when the checkout has none", () => {
    const { folder } = cloned();
    rmSync(join(folder, ".git/info"), { recursive: true, force: true });

    workspace(folder).lend(".hum-review.diff", "diff\n");

    expect(exclude(folder)).toBe(".hum-review.diff\n");
    expect(workspace(folder).uncommitted()).toEqual([]);
  });

  it("is at the project's root when the project is a folder of the repository", () => {
    const { folder } = cloned({ "apps/web/src/list.ts": "a\n" });
    const checkout = workspace(join(folder, "apps/web"));

    const takeBack = checkout.lend(".hum-review.diff", "diff\n");

    expect(existsSync(join(folder, "apps/web/.hum-review.diff"))).toBe(true);
    expect(lines(folder)).toHaveLength(1);
    expect(checkout.uncommitted()).toEqual([]);
    takeBack?.();
    expect(existsSync(join(folder, "apps/web/.hum-review.diff"))).toBe(false);
  });

  it("goes in a worktree's own checkout", () => {
    const folder = repository();
    const tree = join(scratch(), "tree");
    git(folder, "worktree", "add", "--quiet", "-b", "hum/SL-3", tree);

    workspace(tree).lend(".hum-review.diff", "diff\n");

    expect(existsSync(join(tree, ".hum-review.diff"))).toBe(true);
    expect(workspace(tree).uncommitted()).toEqual([]);
  });
});

describe("what the commit a checkout is on holds", () => {
  it("is a file that was committed, changed since or not, and no file that is only new or staged", () => {
    const { folder } = cloned({ "package.json": "{}\n", "src/list.ts": "a\n" });
    writeFileSync(join(folder, "package.json"), '{ "private": true }\n');
    writeFileSync(join(folder, "evidence.md"), "## Intent\n");
    writeFileSync(join(folder, "src/staged.ts"), "new\n");
    git(folder, "add", "src/staged.ts");
    const checkout = workspace(folder);

    expect(checkout.committed("package.json")).toBe(true);
    expect(checkout.committed("src/list.ts")).toBe(true);
    expect(checkout.committed("evidence.md")).toBe(false);
    expect(checkout.committed("src/staged.ts")).toBe(false);
  });

  it("is read from the project's root when the project is a folder of the repository", () => {
    const { folder } = cloned({ "apps/web/package.json": "{}\n", "README.md": "# Box\n" });
    const checkout = workspace(join(folder, "apps/web"));

    expect(checkout.committed("package.json")).toBe(true);
    expect(checkout.committed("README.md")).toBe(false);
  });

  it("is nothing outside a repository", () => {
    expect(workspace(scratch()).committed("package.json")).toBe(false);
  });
});

describe("an item's branch against the default branch", () => {
  const base = {
    "src/list.ts": "export const one = 1;\nexport const two = 2;\n",
    "src/old.ts": "export const old = true;\n",
    "src/moved.ts": "export const moved = 1;\nexport const kept = 2;\nexport const also = 3;\n",
    "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
  };

  it("lists what the branch changes, with each file before and after and the lines it added", () => {
    const { folder } = cloned(base);
    writeFileSync(
      join(folder, "src/list.ts"),
      "export const one = 1;\n// Adds.\nexport const two = 2;\nexport const three = 3;\n",
    );
    rmSync(join(folder, "src/old.ts"));
    renameSync(join(folder, "src/moved.ts"), join(folder, "src/renamed.ts"));
    writeFileSync(join(folder, "src/café.ts"), "export const coffee = true;\n");
    writeFileSync(join(folder, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x09]));
    commit(folder);

    const comparison = workspace(folder).compare("main");

    expect(comparison.base).toBe(git(folder, "rev-parse", "origin/main"));
    expect([...comparison.changes].sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "logo.png", kind: "modified" },
      { path: "src/café.ts", kind: "added" },
      { path: "src/list.ts", kind: "modified" },
      { path: "src/old.ts", kind: "deleted" },
      { path: "src/renamed.ts", kind: "modified", from: "src/moved.ts" },
    ]);
    expect(comparison.before("src/list.ts")).toBe(base["src/list.ts"]);
    expect(comparison.after("src/list.ts")).toContain("// Adds.\n");
    expect(comparison.before("src/old.ts")).toBe(base["src/old.ts"]);
    expect(comparison.after("src/old.ts")).toBeUndefined();
    expect(comparison.before("src/café.ts")).toBeUndefined();
    expect(comparison.after("src/café.ts")).toBe("export const coffee = true;\n");
    expect(comparison.before("logo.png")).toBeUndefined();
    expect(comparison.after("logo.png")).toBeUndefined();
    expect(comparison.addedLines("src/list.ts")).toEqual([2, 4]);
    expect(comparison.addedLines("src/café.ts")).toEqual([1]);
    expect(comparison.addedLines("src/renamed.ts")).toEqual([]);
    expect(comparison.addedLines("src/old.ts")).toEqual([]);
  });

  it("gives each file's diff as git writes it, and none for a file that only moved or isn't text", () => {
    const { folder } = cloned(base);
    writeFileSync(
      join(folder, "src/list.ts"),
      "export const one = 1;\n// Adds.\nexport const two = 2;\nexport const three = 3;\n",
    );
    rmSync(join(folder, "src/old.ts"));
    renameSync(join(folder, "src/moved.ts"), join(folder, "src/renamed.ts"));
    writeFileSync(join(folder, "src/café.ts"), "export const coffee = true;\n");
    writeFileSync(join(folder, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x09]));
    commit(folder);

    const comparison = workspace(folder).compare("main");

    expect(
      comparison
        .patch("src/list.ts")
        ?.split("\n")
        .filter((line) => !line.startsWith("index ")),
    ).toEqual([
      "diff --git a/src/list.ts b/src/list.ts",
      "--- a/src/list.ts",
      "+++ b/src/list.ts",
      "@@ -1,2 +1,4 @@",
      " export const one = 1;",
      "+// Adds.",
      " export const two = 2;",
      "+export const three = 3;",
    ]);
    expect(comparison.patch("src/café.ts")).toMatch(
      /^diff --git a\/src\/café\.ts b\/src\/café\.ts\n[\s\S]*\n\+export const coffee = true;$/,
    );
    expect(comparison.patch("src/old.ts")).toMatch(
      /\n--- a\/src\/old\.ts\n\+\+\+ \/dev\/null\n[\s\S]*\n-export const old = true;$/,
    );
    expect(comparison.patch("src/renamed.ts")).toBeUndefined();
    expect(comparison.patch("src/moved.ts")).toBeUndefined();
    expect(comparison.patch("logo.png")).toBeUndefined();
    expect(comparison.patch("src/never.ts")).toBeUndefined();
  });

  it("names a file's diff from the project's root, whatever the person's own git settings are", () => {
    const { folder } = cloned({ "apps/web/src/list.ts": "a\n", "README.md": "# Box\n" });
    git(folder, "config", "diff.noprefix", "true");
    git(folder, "config", "color.ui", "always");
    writeFileSync(join(folder, "apps/web/src/list.ts"), "a\nb\n");
    writeFileSync(join(folder, "README.md"), "# Changed\n");
    commit(folder);

    const comparison = workspace(join(folder, "apps/web")).compare("main");

    expect(comparison.patch("src/list.ts")).toMatch(
      /^diff --git a\/src\/list\.ts b\/src\/list\.ts\n[\s\S]*\n@@ -1 \+1,2 @@\n a\n\+b$/,
    );
    expect(comparison.patch("README.md")).toBeUndefined();
  });

  it("reads the commit, not the files on disk", () => {
    const { folder } = cloned(base);
    writeFileSync(join(folder, "src/list.ts"), "committed\n");
    commit(folder);
    writeFileSync(join(folder, "src/list.ts"), "not committed\n");
    writeFileSync(join(folder, "src/loose.ts"), "new\n");

    const comparison = workspace(folder).compare("main");

    expect(comparison.changes).toEqual([{ path: "src/list.ts", kind: "modified" }]);
    expect(comparison.after("src/list.ts")).toBe("committed\n");
  });

  it("starts from where the branch left the default branch, however far that one has gone since", () => {
    const { origin, folder } = cloned(base);
    const left = git(folder, "rev-parse", "HEAD");
    writeFileSync(join(folder, "src/new.ts"), "export {};\n");
    commit(folder);
    writeFileSync(join(origin, "src/elsewhere.ts"), "export {};\n");
    commit(origin, "Someone else's work");

    const comparison = workspace(folder).compare("main");

    expect(comparison.base).toBe(left);
    expect(comparison.changes).toEqual([{ path: "src/new.ts", kind: "added" }]);
    // The fetch brought the default branch up to date on the way.
    expect(git(folder, "rev-parse", "origin/main")).toBe(git(origin, "rev-parse", "main"));
  });

  it("names files from the project's root and leaves out the rest of the repository", () => {
    const { folder } = cloned({ "apps/web/src/list.ts": "a\n", "README.md": "# Box\n" });
    writeFileSync(join(folder, "apps/web/src/list.ts"), "a\nb\n");
    writeFileSync(join(folder, "README.md"), "# Changed\n");
    commit(folder);

    const comparison = workspace(join(folder, "apps/web")).compare("main");

    expect(comparison.changes).toEqual([{ path: "src/list.ts", kind: "modified" }]);
    expect(comparison.before("src/list.ts")).toBe("a\n");
    expect(comparison.after("src/list.ts")).toBe("a\nb\n");
    expect(comparison.addedLines("src/list.ts")).toEqual([2]);
  });

  it("holds whatever the person's own git settings are", () => {
    const { folder } = cloned(base);
    git(folder, "config", "diff.noprefix", "true");
    git(folder, "config", "diff.mnemonicPrefix", "true");
    git(folder, "config", "color.ui", "always");
    writeFileSync(join(folder, "src/list.ts"), `${base["src/list.ts"]}export const three = 3;\n`);
    commit(folder);

    expect(workspace(folder).compare("main").addedLines("src/list.ts")).toEqual([3]);
  });

  it("falls back on the local branch without a remote, and says so when there is none to compare with", () => {
    const folder = repository();
    git(folder, "switch", "--quiet", "--create", "hum/SL-1");
    writeFileSync(join(folder, "list.txt"), "flour\n");
    commit(folder);

    expect(workspace(folder).compare("main").changes).toEqual([{ path: "list.txt", kind: "added" }]);
    expect(() => workspace(folder).compare("trunk")).toThrow("git knows no branch trunk to compare this one with.");
  });
});

describe("one of the project's check commands", () => {
  const node = (script: string) => `node -e ${JSON.stringify(script)}`;
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it("passes when it exits with 0, and fails otherwise, with what it printed to both streams in order", async () => {
    const here = workspace(repository());

    const passed = await here.run(node("console.log('one'); console.error('two'); console.log('three')"), 30_000);
    const failed = await here.run(node("console.error('boom'); process.exit(3)"), 30_000);

    expect(passed).toEqual({ passed: true, output: "one\ntwo\nthree\n", timedOut: false });
    expect(failed).toEqual({ passed: false, output: "boom\n", timedOut: false });
  });

  it("runs in a shell, from the project's root, with nothing to read", async () => {
    const folder = repository();
    mkdirSync(join(folder, "apps/web"), { recursive: true });
    const here = workspace(join(folder, "apps/web"));

    const where = await here.run(`${node("console.log(process.cwd())")} && echo done`, 30_000);
    const input = await here.run(node("console.log(JSON.stringify(require('fs').readFileSync(0, 'utf8')))"), 30_000);

    expect(where.output).toBe(`${join(folder, "apps/web")}\ndone\n`);
    expect(input).toMatchObject({ passed: true, output: '""\n' });
  });

  it("fails a command that doesn't exist", async () => {
    const result = await workspace(repository()).run("hum-no-such-command --now", 30_000);

    expect(result.passed).toBe(false);
    expect(result.timedOut).toBe(false);
  });

  it("runs a command given more time than a timer can hold", async () => {
    const result = await workspace(repository()).run(node("console.log('done')"), 1000 * 3_600_000);

    expect(result).toEqual({ passed: true, output: "done\n", timedOut: false });
  });

  it("is stopped when it takes longer than it is given", async () => {
    const result = await workspace(repository()).run(node("console.log('started'); setTimeout(() => {}, 60000)"), 1500);

    expect(result).toMatchObject({ passed: false, timedOut: true });
    expect(result.output).toContain("started\n");
  });

  it("keeps the end of what a command printed, however much it printed", async () => {
    const script = "for (let i = 0; i < 30000; i++) console.log(String(i).padStart(9, '0')); console.log('the end')";

    const result = await workspace(repository()).run(node(script), 30_000);

    expect(result.passed).toBe(true);
    expect(Buffer.byteLength(result.output)).toBe(256 * 1024);
    expect(result.output.endsWith("000029999\nthe end\n")).toBe(true);
  });

  it("is stopped with every process it started", async () => {
    const folder = repository();
    const pidFile = join(folder, "started.pid");
    const started = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
    const starter = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(started)}], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;

    const result = await workspace(folder).run(`${node(starter)}; echo done`, 2000);

    expect(result).toMatchObject({ passed: false, timedOut: true });
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(pid).toBeGreaterThan(0);
    await expect.poll(() => alive(pid), { timeout: 5000 }).toBe(false);
  });
});

describe("pushing an item's branch", () => {
  it("sends it to origin and follows it there", () => {
    const { origin, folder } = cloned();
    writeFileSync(join(folder, "list.txt"), "flour\n");
    const head = commit(folder);

    workspace(folder).push("hum/SL-1");

    expect(git(origin, "rev-parse", "hum/SL-1")).toBe(head);
    expect(git(folder, "rev-parse", "--abbrev-ref", "hum/SL-1@{upstream}")).toBe("origin/hum/SL-1");
    // Nothing new to send is no failure.
    expect(() => workspace(folder).push("hum/SL-1")).not.toThrow();
  });

  it("refuses with git's own words when origin holds commits this checkout lacks, and overwrites nothing", () => {
    const { origin, folder } = cloned();
    const other = scratch();
    git(other, "clone", "--quiet", origin, ".");
    git(other, "switch", "--quiet", "--create", "hum/SL-1");
    writeFileSync(join(other, "theirs.txt"), "theirs\n");
    const theirs = commit(other);
    git(other, "push", "--quiet", "origin", "hum/SL-1");
    writeFileSync(join(folder, "mine.txt"), "mine\n");
    commit(folder);

    expect(() => workspace(folder).push("hum/SL-1")).toThrow(/rejected/);
    expect(git(origin, "rev-parse", "hum/SL-1")).toBe(theirs);
  });

  it("refuses without an origin", () => {
    const folder = repository();
    git(folder, "switch", "--quiet", "--create", "hum/SL-1");

    expect(() => workspace(folder).push("hum/SL-1")).toThrow(/origin/);
  });
});

import { describe, expect, it } from "vitest";
import { changedLines, parsePatches } from "../../src/checks/comparison.js";

const modified = [
  "diff --git a/src/list.ts b/src/list.ts",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/src/list.ts",
  "+++ b/src/list.ts",
  "@@ -1,3 +1,4 @@ export function add() {",
  " export const one = 1;",
  "-export const two = 3;",
  "+export const two = 2;",
  "+export const three = 3;",
  " export const last = 9;",
].join("\n");

const added = [
  "diff --git a/src/new file.ts b/src/new file.ts",
  "new file mode 100644",
  "index 0000000..5d6e7f8",
  "--- /dev/null",
  "+++ b/src/new file.ts\t",
  "@@ -0,0 +1,2 @@",
  "+one",
  "+two",
  "\\ No newline at end of file",
].join("\n");

const deleted = [
  "diff --git a/src/old.ts b/src/old.ts",
  "deleted file mode 100644",
  "index 5d6e7f8..0000000",
  "--- a/src/old.ts",
  "+++ /dev/null",
  "@@ -1,2 +0,0 @@",
  "-old",
  "-older",
].join("\n");

const moved = [
  "diff --git a/src/was.ts b/src/now.ts",
  "similarity index 100%",
  "rename from src/was.ts",
  "rename to src/now.ts",
].join("\n");

const binary = [
  "diff --git a/logo.png b/logo.png",
  "index 1a2b3c4..5d6e7f8 100644",
  "Binary files a/logo.png and b/logo.png differ",
].join("\n");

describe("a branch's diff, file by file", () => {
  it("is cut at each file, named as the branch holds it", () => {
    const patches = parsePatches(`${[modified, added, moved, binary].join("\n")}\n`);

    expect([...patches.keys()]).toEqual(["src/list.ts", "src/new file.ts"]);
    expect(patches.get("src/list.ts")).toBe(modified);
    expect(patches.get("src/new file.ts")).toBe(added);
  });

  it("names a deleted file by where it was", () => {
    expect(parsePatches(`${deleted}\n`)).toEqual(new Map([["src/old.ts", deleted]]));
  });

  it("has nothing for a file that only moved, or that isn't text", () => {
    expect(parsePatches(`${moved}\n${binary}\n`).size).toBe(0);
  });

  it("names a file moved and changed by where it is now", () => {
    const both = [
      "diff --git a/src/was.ts b/src/now.ts",
      "similarity index 80%",
      "rename from src/was.ts",
      "rename to src/now.ts",
      "--- a/src/was.ts",
      "+++ b/src/now.ts",
      "@@ -1 +1 @@",
      "-one",
      "+two",
    ].join("\n");

    expect([...parsePatches(both).keys()]).toEqual(["src/now.ts"]);
  });

  it("doesn't take a line of a file's content for the start of another file", () => {
    const about = [
      "diff --git a/docs/git.md b/docs/git.md",
      "--- a/docs/git.md",
      "+++ b/docs/git.md",
      "@@ -1,2 +1,3 @@",
      " A diff starts with:",
      "+diff --git a/x b/x",
      "-diff --git a/y b/y",
      " diff --git a/z b/z",
    ].join("\n");

    expect(parsePatches(`${about}\n${deleted}`)).toEqual(
      new Map([
        ["docs/git.md", about],
        ["src/old.ts", deleted],
      ]),
    );
  });

  it("reads back a path git wrote between quotes, and leaves out one it can't", () => {
    const quoted = (path: string) =>
      [`diff --git "a/${path}" "b/${path}"`, `--- "a/${path}"`, `+++ "b/${path}"`, "@@ -1 +1 @@", "-a", "+b"].join(
        "\n",
      );
    const gone = (path: string) =>
      [`diff --git "a/${path}" "b/${path}"`, `--- "a/${path}"`, "+++ /dev/null", "@@ -1 +0,0 @@", "-a"].join("\n");

    const patches = parsePatches(
      [quoted('src/say \\"hi\\".ts'), quoted("src/caf\\303\\251.ts"), gone("src/a\\tb.ts")].join("\n"),
    );

    expect([...patches.keys()]).toEqual(['src/say "hi".ts', "src/a\tb.ts"]);
  });

  it("leaves out a file whose headers name no path it knows", () => {
    const odd = ["diff --git a/x b/x", "--- x", "+++ x", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    const unreadable = ["diff --git a/x b/x", '--- "a/x', '+++ "b/x', "@@ -1 +1 @@", "-a", "+b"].join("\n");
    const noOldName = ["diff --git a/x b/x", "+++ /dev/null", "@@ -1 +0,0 @@", "-a"].join("\n");

    expect(parsePatches([odd, unreadable, noOldName].join("\n")).size).toBe(0);
  });

  it("ignores what comes before the first file, and is empty for no diff", () => {
    expect([...parsePatches(`warning: something git said\n${modified}\n`).keys()]).toEqual(["src/list.ts"]);
    expect(parsePatches("").size).toBe(0);
  });
});

describe("the lines a file's diff changes", () => {
  it("are the ones it adds and the ones it takes out, without its headers", () => {
    expect(changedLines(modified)).toBe(3);
    expect(changedLines(added)).toBe(2);
    expect(changedLines(deleted)).toBe(2);
  });

  it("are counted over every hunk, whatever the lines hold", () => {
    const patch = [
      "diff --git a/notes.md b/notes.md",
      "--- a/notes.md",
      "+++ b/notes.md",
      "@@ -1,2 +1,2 @@",
      " # Notes",
      "--- a rule",
      "+++ another",
      "@@ -10 +10,2 @@ ## Later",
      " kept",
      "+",
    ].join("\n");

    expect(changedLines(patch)).toBe(3);
  });

  it("are none for a file that only moved, or for no diff", () => {
    expect(changedLines(moved)).toBe(0);
    expect(changedLines("")).toBe(0);
  });
});

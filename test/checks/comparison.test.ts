import { describe, expect, it } from "vitest";
import { parseAddedLines, parseNameStatus } from "../../src/checks/comparison.js";
import { addedLines } from "./compare.js";

describe("what git says a branch changes", () => {
  it("is read file by file, with where a moved file was", () => {
    const output = ["A", "src/new.ts", "M", "src/list.ts", "D", "src/old.ts", "R087", "src/was.ts", "src/now.ts", ""];

    expect(parseNameStatus(output.join("\0"))).toEqual([
      { path: "src/new.ts", kind: "added" },
      { path: "src/list.ts", kind: "modified" },
      { path: "src/old.ts", kind: "deleted" },
      { path: "src/now.ts", kind: "modified", from: "src/was.ts" },
    ]);
  });

  it("counts a copy as a new file, and a file whose type changed as changed", () => {
    expect(parseNameStatus(["C100", "src/a.ts", "src/b.ts", "T", "bin/run", ""].join("\0"))).toEqual([
      { path: "src/b.ts", kind: "added" },
      { path: "bin/run", kind: "modified" },
    ]);
  });

  it("is empty for a branch that changes nothing", () => {
    expect(parseNameStatus("")).toEqual([]);
  });
});

describe("the lines a branch adds", () => {
  const patch = [
    "diff --git a/src/list.ts b/src/list.ts",
    "index 1a2b3c4..5d6e7f8 100644",
    "--- a/src/list.ts",
    "+++ b/src/list.ts",
    "@@ -2 +2,2 @@ export function add() {",
    "-  return 1;",
    "+  // Adds.",
    "+  return 2;",
    "@@ -9,0 +11 @@",
    "+export const more = true;",
    "@@ -14,2 +15,0 @@",
    "-gone();",
    "-gone();",
    "diff --git a/src/new file.ts b/src/new file.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/new file.ts\t",
    "@@ -0,0 +1,2 @@",
    "+one",
    "+two",
    "\\ No newline at end of file",
    "diff --git a/src/old.ts b/src/old.ts",
    "deleted file mode 100644",
    "--- a/src/old.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-old",
    "",
  ].join("\n");

  it("are numbered as the branch holds the file", () => {
    const added = parseAddedLines(patch);

    expect(added.get("src/list.ts")).toEqual([2, 3, 11]);
    expect(added.get("src/new file.ts")).toEqual([1, 2]);
    expect(added.has("src/old.ts")).toBe(false);
  });

  it("aren't mistaken for a header when one starts like one", () => {
    const tricky = [
      "--- a/notes.md",
      "+++ b/notes.md",
      "@@ -1,0 +2,3 @@",
      "+++ b/other.md",
      "+@@ -1 +1 @@",
      "+plain",
      "",
    ].join("\n");

    expect([...parseAddedLines(tricky)]).toEqual([["notes.md", [2, 3, 4]]]);
  });

  it("are read for a path git wrote between quotes", () => {
    const quoted = ['--- "a/src/caf\\303\\251.ts"', '+++ "b/src/tab\\there.ts"', "@@ -0,0 +1 @@", "+x", ""].join("\n");

    expect([...parseAddedLines(quoted).keys()]).toEqual(["src/tab\there.ts"]);
  });
});

describe("the comparison the tests build from two sets of files", () => {
  it("marks the lines a diff would", () => {
    expect(addedLines("a\nb\nc", "a\nx\nb\nc\nc")).toEqual([2, 5]);
    expect(addedLines("", "a\nb")).toEqual([1, 2]);
    expect(addedLines("a\nb", "a\nb")).toEqual([]);
  });
});

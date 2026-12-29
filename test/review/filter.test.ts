import { describe, expect, it } from "vitest";
import type { Comparison } from "../../src/checks/comparison.js";
import { depthOf, filterChanges, renderDiff } from "../../src/review/filter.js";
import { comparisonOf } from "../checks/compare.js";

/** A branch that adds each of these files, with two lines in each. */
const adding = (paths: readonly string[], more: Record<string, string> = {}) =>
  comparisonOf({}, { ...Object.fromEntries(paths.map((path) => [path, "one\ntwo"])), ...more });

const droppedOf = (comparison: Comparison, ignore: readonly string[] = []) =>
  Object.fromEntries(filterChanges(comparison, ignore).dropped.map((each) => [each.path, each.why]));

describe("what a reviewer is handed of a branch", () => {
  it("keeps the code and its tests, in the order the branch lists them", () => {
    const reviewed = filterChanges(adding(["src/lists/tick.ts", "src/lists/tick.test.ts", "README.md"]), []);

    expect(reviewed.kept.map((change) => change.path)).toEqual([
      "README.md",
      "src/lists/tick.test.ts",
      "src/lists/tick.ts",
    ]);
    expect(reviewed.dropped).toEqual([]);
    expect(reviewed.changedLines).toBe(6);
  });

  it.each([
    ["package-lock.json", "lockfile"],
    ["apps/web/pnpm-lock.yaml", "lockfile"],
    ["yarn.lock", "lockfile"],
    ["Cargo.lock", "lockfile"],
    ["bun.lockb", "lockfile"],
    ["go.sum", "lockfile"],
    ["src/lists/__snapshots__/tick.test.ts.snap", "snapshot"],
    ["test/list.snap", "snapshot"],
    ["vendor/markdown/parse.go", "vendored"],
    ["web/node_modules/left-pad/index.js", "vendored"],
    ["third_party/zlib/inflate.c", "vendored"],
    ["public/app.min.js", "generated"],
    ["public/app.js.map", "generated"],
    ["src/api/client.generated.ts", "generated"],
    ["src/api/types.gen.ts", "generated"],
    ["proto/list.pb.go", "generated"],
    ["proto/list_pb2.py", "generated"],
    ["src/__generated__/schema.ts", "generated"],
  ])("leaves out %s as %s", (path, why) => {
    const reviewed = filterChanges(adding([path, "src/list.ts"]), []);

    expect(reviewed.dropped).toEqual([{ path, why }]);
    expect(reviewed.kept.map((change) => change.path)).toEqual(["src/list.ts"]);
  });

  it("counts only the lines of the files it keeps", () => {
    const comparison = comparisonOf(
      { "src/list.ts": "a\nb", "src/old.ts": "x\ny\nz" },
      { "src/list.ts": "a\nc", "src/new.ts": "one", "package-lock.json": "1\n2\n3\n4\n5\n6\n7\n8\n9" },
    );

    const reviewed = filterChanges(comparison, []);

    expect(reviewed.dropped).toEqual([{ path: "package-lock.json", why: "lockfile" }]);
    // One line taken out and one added in list.ts, one added in new.ts, three taken out with old.ts.
    expect(reviewed.changedLines).toBe(6);
  });

  it("counts no line for a file that only moved", () => {
    const moved = comparisonOf(
      { "src/was.ts": "one\ntwo" },
      { "src/now.ts": "one\ntwo" },
      { "src/now.ts": "src/was.ts" },
    );

    expect(filterChanges(moved, [])).toEqual({
      kept: [{ path: "src/now.ts", kind: "modified", from: "src/was.ts" }],
      dropped: [],
      changedLines: 0,
    });
  });

  it("leaves out what the project's own settings name, before any other reason", () => {
    const comparison = adding(["docs/api/list.md", "src/list.ts", "fixtures/big.json", "package-lock.json"]);

    expect(droppedOf(comparison, ["docs/api/", "**/*.json"])).toEqual({
      "docs/api/list.md": "ignored",
      "fixtures/big.json": "ignored",
      "package-lock.json": "ignored",
    });
  });

  describe("with the project's .gitattributes", () => {
    it("leaves out what it marks as generated or vendored", () => {
      const comparison = adding(["dist/app.js", "lib/legacy/dates.js", "src/db/schema.ts", "src/list.ts"], {
        ".gitattributes": [
          "# What code hosts fold in a diff.",
          "",
          "* text=auto",
          "*.png binary",
          "*.ts whitespace=trailing-space,tab-in-indent",
          "dist/** linguist-generated",
          "lib/legacy/** linguist-vendored=true",
          "schema.ts   linguist-generated=true   -diff",
        ].join("\n"),
      });

      expect(droppedOf(comparison)).toEqual({
        "dist/app.js": "generated",
        "lib/legacy/dates.js": "vendored",
        "src/db/schema.ts": "generated",
      });
    });

    it("lets a later line take a file back", () => {
      const comparison = adding(["docs/api.md", "docs/intro.md", "docs/guide.md"], {
        ".gitattributes": [
          "docs/*.md linguist-generated",
          "docs/intro.md linguist-generated=false",
          "docs/guide.md -linguist-generated",
        ].join("\n"),
      });

      expect(droppedOf(comparison)).toEqual({ "docs/api.md": "generated" });
    });

    it("has a file the project unmarks reviewed, whatever its name looks like", () => {
      const comparison = adding(["src/api.gen.ts", "src/list.gen.ts", "vendor/dates/index.js"], {
        ".gitattributes": ["src/api.gen.ts -linguist-generated", "vendor/dates/** linguist-vendored=false"].join("\n"),
      });

      expect(droppedOf(comparison)).toEqual({ "src/list.gen.ts": "generated" });
    });

    it("reads it as the branch holds it, not as the base did", () => {
      const comparison = comparisonOf(
        { ".gitattributes": "docs/** linguist-generated" },
        { ".gitattributes": "", "docs/api.md": "one" },
      );

      expect(filterChanges(comparison, []).dropped).toEqual([]);
    });
  });
});

describe("how deep a review goes", () => {
  const settings = { fullAbove: 4, sensitivePaths: ["**/auth/**", "db/migrations/"] };

  it("is light for a small change that touches nothing sensitive", () => {
    expect(depthOf(filterChanges(adding(["src/list.ts", "src/tick.ts"]), []), settings)).toEqual({
      depth: "light",
      why: "4 changed lines, none on a sensitive path",
    });
    expect(depthOf(filterChanges(comparisonOf({}, { "src/list.ts": "one" }), []), settings).why).toBe(
      "1 changed line, none on a sensitive path",
    );
  });

  it("is full above the project's number of changed lines", () => {
    expect(depthOf(filterChanges(adding(["src/a.ts", "src/b.ts", "src/c.ts"]), []), settings)).toEqual({
      depth: "full",
      why: "6 changed lines, more than 4",
    });
  });

  it("doesn't count what the filter leaves out", () => {
    const reviewed = filterChanges(adding(["src/a.ts", "package-lock.json", "yarn.lock"]), []);

    expect(depthOf(reviewed, settings).depth).toBe("light");
  });

  it("is full for a change to a sensitive path, however small and whatever its case", () => {
    expect(depthOf(filterChanges(comparisonOf({}, { "src/Auth/session.ts": "one" }), []), settings)).toEqual({
      depth: "full",
      why: "it changes `src/Auth/session.ts`, a sensitive path",
    });
  });

  it("is full for a file moved out of a sensitive path", () => {
    const moved = comparisonOf(
      { "db/migrations/004.sql": "alter table" },
      { "db/old/004.sql": "alter table" },
      { "db/old/004.sql": "db/migrations/004.sql" },
    );

    expect(depthOf(filterChanges(moved, []), settings)).toEqual({
      depth: "full",
      why: "it changes `db/migrations/004.sql`, a sensitive path",
    });
  });

  it("isn't full for a sensitive file the filter left out", () => {
    const reviewed = filterChanges(adding(["src/auth/__snapshots__/login.snap"]), []);

    expect(depthOf(reviewed, settings).depth).toBe("light");
  });
});

describe("the diff a reviewer reads", () => {
  it("holds each kept file's diff, a deleted file by its name, and the names of what was left out", () => {
    const comparison = comparisonOf(
      { "src/list.ts": "a\nb", "src/old.ts": "x\ny\nz" },
      { "src/list.ts": "a\nc", "package-lock.json": "{}", "docs/api.md": "# API", "vendor/pad.js": "pad" },
    );
    const reviewed = filterChanges(comparison, ["docs/api.md"]);

    expect(renderDiff(comparison, reviewed)).toBe(
      [
        "diff --git a/src/list.ts b/src/list.ts",
        "--- a/src/list.ts",
        "+++ b/src/list.ts",
        "@@ -1,2 +1,2 @@",
        " a",
        "+c",
        "-b",
        "",
        "Deleted: src/old.ts (3 lines)",
        "",
        "Changed too, and left out of this review:",
        "  docs/api.md (left out by the project's settings)",
        "  package-lock.json (a lockfile)",
        "  vendor/pad.js (vendored code)",
        "",
      ].join("\n"),
    );
  });

  it("names the other reasons a file is left out", () => {
    const comparison = adding(["test/list.snap", "public/app.min.js"]);

    expect(renderDiff(comparison, filterChanges(comparison, []))).toBe(
      [
        "Changed too, and left out of this review:",
        "  public/app.min.js (generated)",
        "  test/list.snap (a snapshot)",
        "",
      ].join("\n"),
    );
  });

  it("says so when a file changed with no text to show", () => {
    const moved = comparisonOf({ "src/was.ts": "one" }, { "src/now.ts": "one" }, { "src/now.ts": "src/was.ts" });
    const image: Comparison = { ...adding(["logo.png"]), patch: () => undefined };

    expect(renderDiff(moved, filterChanges(moved, []))).toBe(
      "Changed, with no text to show: src/now.ts, moved from src/was.ts\n",
    );
    expect(renderDiff(image, filterChanges(image, []))).toBe("Changed, with no text to show: logo.png\n");
  });

  it("counts no line for a deleted file that wasn't text", () => {
    const comparison: Comparison = { ...comparisonOf({ "logo.png": "bytes" }, {}), patch: () => undefined };

    expect(renderDiff(comparison, filterChanges(comparison, []))).toBe("Deleted: logo.png (0 lines)\n");
  });

  it("has no list of what was left out when nothing was", () => {
    const comparison = comparisonOf({}, { "src/list.ts": "one" });

    expect(renderDiff(comparison, filterChanges(comparison, []))).not.toContain("left out");
  });
});

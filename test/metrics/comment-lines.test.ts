import { describe, expect, it } from "vitest";
import { commentLinesAdded } from "../../src/metrics/comment-lines.js";
import { filterChanges } from "../../src/review/filter.js";
import { comparisonOf, type Files } from "../checks/compare.js";

const LIST = `// Builds a shopping list from recipes.
export function add(list: string[], item: string): string[] {
  /* A list never holds
     the same item twice. */
  if (list.includes(item)) return list;
  return [...list, item]; // Kept in the order added.
}
`;

const UNITS = `"""Converts between units."""

# A cup is a US cup.
CUP_ML = 240


def to_ml(cups):
    return cups * CUP_ML  # Rounded by the caller.
`;

/** What the review counts on a branch: the comment lines added in the files its filter keeps. */
function counted(before: Files, after: Files, ignore: string[] = []): { changedLines: number; commentLines: number } {
  const comparison = comparisonOf(before, after);
  const reviewed = filterChanges(comparison, ignore);
  return { changedLines: reviewed.changedLines, commentLines: commentLinesAdded(comparison, reviewed.kept) };
}

describe("the comment lines an item adds", () => {
  it("are counted in each language by its own rules: a line of code that ends in a comment, a docstring", () => {
    expect(counted({}, { "src/lists/list.ts": LIST })).toEqual({ changedLines: 7, commentLines: 4 });
    expect(counted({}, { "tools/units.py": UNITS })).toEqual({ changedLines: 8, commentLines: 3 });
    expect(counted({}, { "src/lists/list.ts": LIST, "tools/units.py": UNITS })).toEqual({
      changedLines: 15,
      commentLines: 7,
    });
  });

  it("are only the ones the branch added, not the ones the file already held", () => {
    const after = LIST.replace(
      "  return [...list, item];",
      "  // Lower case, so that Salt and salt are one.\n  return [...list, item.toLowerCase()];",
    );

    expect(counted({ "src/lists/list.ts": LIST }, { "src/lists/list.ts": after }).commentLines).toBe(2);
  });

  it("leave out the files the review filter leaves out, as the changed lines do", () => {
    const files = {
      "src/lists/list.ts": LIST,
      "vendor/units/index.js": "// Copied from a library.\nmodule.exports = {};\n",
      "src/generated/schema.ts": "// Written by a tool.\nexport {};\n",
    };

    expect(counted({}, files, ["src/generated/"])).toEqual({ changedLines: 7, commentLines: 4 });
  });

  it("count none in a file that was deleted, or of a kind Hum doesn't know", () => {
    const before = { "src/old.ts": "// Gone.\nexport {};\n" };
    const after = { "notes/list.txt": "// Not a comment: this is prose.\n# Neither is this.\n" };

    expect(counted(before, after).commentLines).toBe(0);
  });

  it("count none in a file the branch doesn't hold", () => {
    const comparison = comparisonOf({}, {});

    expect(commentLinesAdded(comparison, [{ path: "src/lists/list.ts", kind: "added" }])).toBe(0);
  });
});

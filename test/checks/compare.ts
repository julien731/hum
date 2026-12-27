// A branch against its base, from two sets of files, the way the checkout answers from git.

import type { Change, Comparison } from "../../src/checks/comparison.js";

export type Files = Readonly<Record<string, string>>;

/** The numbers of the lines of `after` that a diff with `before` would mark as added. */
export function addedLines(before: string, after: string): number[] {
  const a = before.split("\n");
  const b = after.split("\n");
  // The longest run of lines both hold in the same order is what a diff leaves alone.
  const kept: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = kept[i] as number[];
      const below = kept[i + 1] as number[];
      row[j] = a[i] === b[j] ? (below[j + 1] as number) + 1 : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const added: number[] = [];
  for (let i = 0, j = 0; j < b.length; ) {
    if (i < a.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (i < a.length && ((kept[i + 1] as number[])[j] as number) >= ((kept[i] as number[])[j + 1] as number)) {
      i++;
    } else {
      added.push(++j);
    }
  }
  return added;
}

/** One hunk holding every line, which is how a short file's diff reads. */
function patchOf(path: string, from: string, before: string | undefined, after: string | undefined): string {
  const a = before === undefined ? [] : before.split("\n");
  const b = after === undefined ? [] : after.split("\n");
  const added = new Set(addedLines(before ?? "", after ?? "").filter((line) => line <= b.length));
  const body: string[] = [];
  let i = 0;
  for (let j = 0; j < b.length; j++) {
    if (added.has(j + 1)) {
      body.push(`+${b[j]}`);
      continue;
    }
    while (i < a.length && a[i] !== b[j]) body.push(`-${a[i++]}`);
    body.push(` ${b[j]}`);
    i++;
  }
  while (i < a.length) body.push(`-${a[i++]}`);
  return [
    `diff --git a/${from} b/${path}`,
    before === undefined ? "--- /dev/null" : `--- a/${from}`,
    after === undefined ? "+++ /dev/null" : `+++ b/${path}`,
    `@@ -${before === undefined ? 0 : 1},${a.length} +${after === undefined ? 0 : 1},${b.length} @@`,
    ...body,
  ].join("\n");
}

/** `moved` maps a file's new path to the one it had. */
export function comparisonOf(before: Files, after: Files, moved: Files = {}): Comparison {
  const from = new Set(Object.values(moved));
  const changes: Change[] = [];
  for (const path of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const was = moved[path];
    if (was !== undefined) changes.push({ path, kind: "modified", from: was });
    else if (from.has(path) && !(path in after)) continue;
    else if (!(path in before)) changes.push({ path, kind: "added" });
    else if (!(path in after)) changes.push({ path, kind: "deleted" });
    else if (before[path] !== after[path]) changes.push({ path, kind: "modified" });
  }
  return {
    base: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
    changes,
    before: (path) => before[path],
    after: (path) => after[path],
    addedLines(path) {
      const now = after[path];
      if (now === undefined) return [];
      return addedLines(before[moved[path] ?? path] ?? "", now).filter((line) => line <= now.split("\n").length);
    },
    patch(path) {
      const from = moved[path] ?? path;
      if (before[from] === after[path]) return undefined;
      return patchOf(path, from, before[from], after[path]);
    },
  };
}

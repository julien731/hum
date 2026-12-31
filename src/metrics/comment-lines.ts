// How much of what an item adds is comments. Agents copy the density of comments they find, so it is
// measured for each pairing (M2/BR-19), on the same files as the changed lines it is compared with.

import type { Change, Comparison } from "../checks/comparison.js";
import { scan, syntaxOf } from "../checks/source.js";

/**
 * How many of the lines the branch added hold a comment, in `changes`: the ones the review filter
 * keeps. A line of code that ends with a comment is one. A file of a kind Hum doesn't know has none.
 */
export function commentLinesAdded(comparison: Comparison, changes: readonly Change[]): number {
  let lines = 0;
  for (const change of changes) {
    const syntax = change.kind === "deleted" ? undefined : syntaxOf(change.path);
    const text = syntax && comparison.after(change.path);
    if (!syntax || text === undefined) continue;
    const scanned = scan(text, syntax);
    lines += comparison.addedLines(change.path).filter((line) => (scanned[line - 1]?.comment ?? "") !== "").length;
  }
  return lines;
}

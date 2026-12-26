// What an item's branch changes, as the checks read it. The checkout answers from git; the tests
// answer from two sets of files.

export type ChangeKind = "added" | "modified" | "deleted";

export interface Change {
  /** From the project's root. */
  path: string;
  kind: ChangeKind;
  /** The path the file had before, when the branch moved it. */
  from?: string;
}

/** An item's branch against the commit where it left the default branch. */
export interface Comparison {
  /** The commit the branch is compared with. */
  base: string;
  changes: readonly Change[];
  /** A file as the base holds it. Undefined when it isn't there, or isn't text. */
  before(path: string): string | undefined;
  /** A file as the branch holds it. Undefined when it isn't there, or isn't text. */
  after(path: string): string | undefined;
  /** The numbers of the lines the branch added to a file, counted in the file as the branch holds it. */
  addedLines(path: string): readonly number[];
}

/** Reads `git diff --name-status -z`: a status, then one path, or two for a file that moved. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
export function parseNameStatus(output: string): Change[] {
  const fields = output.split("\0");
  const changes: Change[] = [];
  for (let at = 0; at < fields.length; ) {
    const status = fields[at++] ?? "";
    if (status === "") continue;
    const first = fields[at++] ?? "";
    if (status.startsWith("R")) {
      changes.push({ path: fields[at++] ?? "", kind: "modified", from: first });
    } else if (status.startsWith("C")) {
      changes.push({ path: fields[at++] ?? "", kind: "added" });
    } else {
      changes.push({ path: first, kind: status === "A" ? "added" : status === "D" ? "deleted" : "modified" });
    }
  }
  return changes;
}

/** Git writes a path with unusual characters between quotes, with escapes. One it can't read back is left out. */
function unquote(path: string): string | undefined {
  if (!path.startsWith('"')) return path;
  try {
    const parsed: unknown = JSON.parse(path);
    return typeof parsed === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Reads `git diff --unified=0`: for each file, the lines its hunks add. A hunk's own lines are counted
 * and skipped, so that an added line which looks like a header isn't taken for one.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
export function parseAddedLines(patch: string): Map<string, number[]> {
  const added = new Map<string, number[]>();
  const lines = patch.split("\n");
  let current: number[] | undefined;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? "";
    if (line.startsWith("+++ ")) {
      const path = unquote(line.slice(4).replace(/\t$/, ""));
      current = undefined;
      if (path?.startsWith("b/")) {
        current = [];
        added.set(path.slice(2), current);
      }
      continue;
    }
    const hunk = HUNK.exec(line);
    if (!hunk) continue;
    const removed = Number(hunk[1] ?? "1");
    const start = Number(hunk[2]);
    const count = Number(hunk[3] ?? "1");
    for (let n = 0; n < count; n++) current?.push(start + n);
    let body = removed + count;
    while (body > 0 && at + 1 < lines.length) {
      at++;
      if (!(lines[at] ?? "").startsWith("\\")) body--;
    }
  }
  return added;
}

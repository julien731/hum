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

function changeOf(status: string, path: string, first: string): Change {
  if (status.startsWith("R")) return { path, kind: "modified", from: first };
  if (status.startsWith("C")) return { path, kind: "added" };
  return { path, kind: status === "A" ? "added" : status === "D" ? "deleted" : "modified" };
}

/** Reads `git diff --name-status -z`: a status, then one path, or two for a file that moved. */
export function parseNameStatus(output: string): Change[] {
  const fields = output.split("\0");
  const changes: Change[] = [];
  for (let at = 0; at < fields.length; ) {
    const status = fields[at++] ?? "";
    if (status === "") continue;
    const first = fields[at++] ?? "";
    const second = /^[RC]/.test(status) ? (fields[at++] ?? "") : first;
    changes.push(changeOf(status, second, first));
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

/** The file a `+++` line names on the branch's side, when git names one it can be read back from. */
function headerPath(line: string): string | undefined {
  const path = unquote(line.slice(4).replace(/\t$/, ""));
  return path?.startsWith("b/") ? path.slice(2) : undefined;
}

/** The lines a hunk's header says it adds, and how many lines follow the header. */
function readHunk(line: string): { added: number[]; body: number } | undefined {
  const hunk = HUNK.exec(line);
  if (!hunk) return undefined;
  const removed = Number(hunk[1] ?? "1");
  const start = Number(hunk[2]);
  const count = Number(hunk[3] ?? "1");
  return { added: Array.from({ length: count }, (_, n) => start + n), body: removed + count };
}

/** The last of a hunk's `body` lines, from its header at `at`. A note about a missing newline isn't one. */
function hunkEnd(lines: readonly string[], at: number, body: number): number {
  let end = at;
  for (let left = body; left > 0 && end + 1 < lines.length; ) {
    end++;
    if (!(lines[end] ?? "").startsWith("\\")) left--;
  }
  return end;
}

/**
 * Reads `git diff --unified=0`: for each file, the lines its hunks add. A hunk's own lines are counted
 * and skipped, so that an added line which looks like a header isn't taken for one.
 */
export function parseAddedLines(patch: string): Map<string, number[]> {
  const added = new Map<string, number[]>();
  const lines = patch.split("\n");
  let current: number[] | undefined;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? "";
    if (line.startsWith("+++ ")) {
      const path = headerPath(line);
      current = path === undefined ? undefined : [];
      if (path !== undefined && current) added.set(path, current);
      continue;
    }
    const hunk = readHunk(line);
    if (!hunk) continue;
    current?.push(...hunk.added);
    at = hunkEnd(lines, at, hunk.body);
  }
  return added;
}

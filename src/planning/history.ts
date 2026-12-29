// What a project's git history says about how its files change, read as pieces of work: what reached
// the branch in one go, a merged pull request or a commit made straight on it.

import { execFileSync } from "node:child_process";

export interface FileChange {
  /** From the project's root, as the commit leaves it. */
  path: string;
  /** The path the file had before, when the commit moved it. */
  from?: string;
  created: boolean;
  /** Zero, as `removed`, for a file that isn't text. */
  added: number;
  removed: number;
}

export interface Commit {
  hash: string;
  parents: string[];
  /** Against its first parent, so a merge holds everything it brought. */
  changes: FileChange[];
}

export interface PieceOfWork {
  changes: readonly FileChange[];
  /** What each commit of the piece changed. A commit made straight on the branch is its own. */
  commits: ReadonlyArray<readonly FileChange[]>;
}

export interface History {
  /** The branch it was read from, as git names it. */
  branch: string;
  /** Newest first. */
  pieces: PieceOfWork[];
  /** True when the clone doesn't hold the whole history. */
  shallow: boolean;
  /** The files the branch holds, from the project's root. */
  files: string[];
  /** The project's `.gitattributes`, when it has one. */
  attributes: string | undefined;
}

/** Older work says little about how the project's files change today. */
const MOST_PIECES = 500;
const MAX_OUTPUT = 256 * 1024 * 1024;
/** Starts a commit in the log. Everything else git prints there starts with a colon, a number or a path. */
const MARK = "\u0001";

function git(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: MAX_OUTPUT,
    });
  } catch {
    return undefined;
  }
}

/** The fields of git's `-z` output, read one after the other. */
type Fields = { next(): string | undefined };

function fieldsOf(output: string): Fields {
  const fields = output.split("\0");
  let at = 0;
  return { next: () => fields[at++]?.replace(/^\n/, "") };
}

/** Reads a file's status, `:<modes> <objects> <status>`, and the path or the two paths after it. */
function readStatus(field: string, fields: Fields): FileChange {
  const status = field.slice(field.lastIndexOf(" ") + 1);
  const from = /^[RC]/.test(status) ? fields.next() : undefined;
  return {
    path: fields.next() ?? "",
    ...(status.startsWith("R") && from !== undefined ? { from } : {}),
    created: /^[AC]/.test(status),
    added: 0,
    removed: 0,
  };
}

/** Reads a file's counted lines, `<added>\t<removed>\t<path>`, into its change. */
function readCounts(field: string, fields: Fields, changes: ReadonlyMap<string, FileChange>): void {
  const [, added, removed, named] = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(field) ?? [];
  if (named === undefined) return;
  let path = named;
  if (path === "") {
    // A moved file has no path here: the one it left and the one it has follow.
    fields.next();
    path = fields.next() ?? "";
  }
  const change = changes.get(path);
  if (!change || added === "-") return;
  change.added = Number(added);
  change.removed = Number(removed);
}

/**
 * Reads `git log --raw --numstat -z` with a format of `%x01%H %P`. Each commit is its header, then a
 * status for each file, then the counted lines of each file.
 */
export function parseLog(output: string): Commit[] {
  const commits: Commit[] = [];
  const fields = fieldsOf(output);
  let changes = new Map<string, FileChange>();
  for (let field = fields.next(); field !== undefined; field = fields.next()) {
    if (field.startsWith(MARK)) {
      const [hash = "", ...parents] = field.slice(1).trim().split(" ");
      commits.push({ hash, parents, changes: [] });
      changes = new Map();
    } else if (field.startsWith(":")) {
      const change = readStatus(field, fields);
      changes.set(change.path, change);
      commits.at(-1)?.changes.push(change);
    } else {
      readCounts(field, fields, changes);
    }
  }
  return commits;
}

/** The commits `from` leads to that no piece of work has claimed yet. */
function claim(from: readonly string[], known: ReadonlyMap<string, Commit>, claimed: Set<string>): Commit[] {
  const found: Commit[] = [];
  const waiting = [...from];
  for (let hash = waiting.pop(); hash !== undefined; hash = waiting.pop()) {
    const commit = known.get(hash);
    if (commit === undefined || claimed.has(hash)) continue;
    claimed.add(hash);
    found.push(commit);
    waiting.push(...commit.parents);
  }
  return found;
}

/** Groups commits into pieces of work, newest first. `tip` is the commit the branch is on. */
export function piecesOf(commits: readonly Commit[], tip: string): PieceOfWork[] {
  const known = new Map(commits.map((commit) => [commit.hash, commit]));
  const line: Commit[] = [];
  for (let commit = known.get(tip); commit !== undefined; commit = known.get(commit.parents[0] ?? "")) {
    line.push(commit);
  }
  const claimed = new Set(line.map((commit) => commit.hash));
  // Oldest first, so that work a later branch was started from stays with the merge that brought it.
  return line
    .reverse()
    .map(({ changes, parents }) => {
      const brought = claim(parents.slice(1), known, claimed).filter((commit) => commit.parents.length < 2);
      return { changes, commits: parents.length < 2 ? [changes] : brought.map((commit) => commit.changes) };
    })
    .reverse();
}

/**
 * Reads the history of the project in `cwd` from the default branch as `origin` was last fetched, or
 * from the checkout's own branch when git doesn't know it. Undefined when there is no commit to read.
 */
export function readHistory(cwd: string): History | undefined {
  const line = (args: string[]) => git(cwd, args)?.trim() || undefined;
  const commitOf = (ref: string) => line(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const published = line(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const publishedTip = published && commitOf(`refs/remotes/${published}`);
  const tip = publishedTip || commitOf("HEAD");
  if (tip === undefined) return undefined;
  const branch = (publishedTip && published) || line(["branch", "--show-current"]) || "HEAD";

  const newest = line(["rev-list", "--first-parent", `--max-count=${MOST_PIECES + 1}`, tip])?.split("\n") ?? [];
  const before = newest[MOST_PIECES];
  // `--relative` writes paths from the project's root and drops what is outside it. The other options
  // undo what a person's own git settings could change in the output.
  const log = git(cwd, [
    ...["-c", "log.showSignature=false", "log", "--topo-order", "--diff-merges=first-parent", "--find-renames"],
    ...["--relative", "--raw", "--numstat", "-z", "--no-color", "--no-ext-diff", "--no-textconv"],
    ...[`--format=${MARK}%H %P`, tip, ...(before === undefined ? [] : [`^${before}`]), "--"],
  ]);
  if (log === undefined) return undefined;
  return {
    branch,
    pieces: piecesOf(parseLog(log), tip),
    shallow: line(["rev-parse", "--is-shallow-repository"]) === "true",
    files: (git(cwd, ["ls-tree", "-r", "--name-only", "-z", tip]) ?? "").split("\0").filter((path) => path !== ""),
    attributes: git(cwd, ["show", `${tip}:./.gitattributes`]),
  };
}

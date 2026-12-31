// Which files a project's work keeps meeting in, and the shared-file rule their history suggests. A
// person decides: the past says how a file was changed, not how the next plan will change it.

import type { SharedFileRuleKind } from "../model/documents.js";
import { leftOutBy } from "../review/filter.js";
import type { FileChange, History, PieceOfWork } from "./history.js";

/** With fewer pieces of work than this, a file changed often is a coincidence. */
export const FEWEST_PIECES = 10;
/** A file is listed from this many pieces of work, and from this share of all of them. */
const LEAST_CHANGES = 3;
const LEAST_SHARE = 0.02;
const MOST_FILES = 15;
/** The share of added lines from which a file's changes were nearly all additions. */
export const NEARLY_ALL = 0.9;

export interface SharedFile {
  path: string;
  rule: SharedFileRuleKind;
  /** How many pieces of work changed it, not counting one that created it. */
  pieces: number;
  /** How many commits of those pieces changed it. */
  commits: number;
  /** Lines added and removed over all of them. */
  added: number;
  removed: number;
  /** How many of the pieces of work did nearly nothing but add lines to it. */
  additive: number;
}

export interface Suggestions {
  /** Pieces of work that changed the project. */
  pieces: number;
  /** The files, the ones the most pieces of work changed first. Empty when `pieces` is too few to tell. */
  files: SharedFile[];
  /** How many more files were changed as often as the ones listed ask for. */
  more: number;
  /** How many pieces of work a file needed to be listed. */
  least: number;
}

type Tally = Omit<SharedFile, "path" | "rule">;

const nearlyAllAdded = (added: number, removed: number) => added > 0 && added >= NEARLY_ALL * (added + removed);

/**
 * One large addition can outweigh many small edits in the lines, and `add-only` lets items run at the
 * same time, so half of the pieces of work have to agree with the total.
 */
const ruleOf = ({ added, removed, additive, pieces }: Tally): SharedFileRuleKind =>
  nearlyAllAdded(added, removed) && additive * 2 >= pieces ? "add-only" : "serial";

/** Counts the changes to each file, under the name it has today. */
function tally(pieces: readonly PieceOfWork[]): Map<string, Tally> {
  const tallies = new Map<string, Tally>();
  /** For a name a file had, the one it has today. Filled from the newest change back. */
  const today = new Map<string, string>();
  const nameOf = (path: string) => today.get(path) ?? path;
  const count = (change: FileChange, commits: PieceOfWork["commits"]) => {
    const path = nameOf(change.path);
    if (change.from !== undefined) today.set(change.from, path);
    // Nobody else can be working on a file that isn't there yet.
    if (change.created) return;
    const names = [change.path, change.from];
    const touching = commits.filter((commit) => commit.some((each) => names.includes(each.path))).length;
    const so = tallies.get(path) ?? { pieces: 0, commits: 0, added: 0, removed: 0, additive: 0 };
    tallies.set(path, {
      pieces: so.pieces + 1,
      // A merge can change a file none of its commits did, when it settles a conflict.
      commits: so.commits + Math.max(1, touching),
      added: so.added + change.added,
      removed: so.removed + change.removed,
      additive: so.additive + (nearlyAllAdded(change.added, change.removed) ? 1 : 0),
    });
  };
  for (const piece of pieces) for (const change of piece.changes) count(change, piece.commits);
  return tallies;
}

/** Specs and plans change through pull requests of their own, not through the items built from them. */
const isPlanning = (path: string) => path.startsWith("hum/specs/");

export function suggestSharedFiles(history: Pick<History, "pieces" | "files" | "attributes">): Suggestions {
  const pieces = history.pieces.filter((piece) => piece.changes.length > 0);
  const least = Math.max(LEAST_CHANGES, Math.ceil(pieces.length * LEAST_SHARE));
  if (pieces.length < FEWEST_PIECES) return { pieces: pieces.length, files: [], more: 0, least };

  const there = new Set(history.files);
  const leftOut = leftOutBy(history.attributes);
  const files = [...tally(pieces)]
    .filter(([path, { pieces }]) => pieces >= least && there.has(path) && !isPlanning(path) && !leftOut(path))
    .map(([path, counted]) => ({ path, rule: ruleOf(counted), ...counted }))
    .sort((a, b) => b.pieces - a.pieces || b.commits - a.commits || (a.path < b.path ? -1 : 1));
  return {
    pieces: pieces.length,
    files: files.slice(0, MOST_FILES),
    more: Math.max(0, files.length - MOST_FILES),
    least,
  };
}

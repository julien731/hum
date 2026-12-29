// What a reviewer reads of an item's branch, and how deeply (M2/BR-6). A lockfile, a generated file,
// a snapshot or vendored code costs a reviewer attention and tells it nothing the rest doesn't. The
// same filter says how many lines an item changed, wherever that is measured (M2/TD-12).

import { type Change, type Comparison, changedLines } from "../checks/comparison.js";
import { pathMatcher } from "../checks/glob.js";
import type { ReviewDepth } from "../model/records.js";

export type LeftOut = "lockfile" | "generated" | "snapshot" | "vendored" | "ignored";

const KINDS: ReadonlyArray<{ why: LeftOut; matches: (path: string) => boolean }> = [
  {
    why: "lockfile",
    matches: pathMatcher([
      "**/*.lock",
      "**/*.lockb",
      "**/*.lockfile",
      "**/package-lock.json",
      "**/npm-shrinkwrap.json",
      "**/pnpm-lock.yaml",
      "**/packages.lock.json",
      "**/go.sum",
    ]),
  },
  {
    why: "snapshot",
    matches: pathMatcher(["**/__snapshots__/**", "**/*.snap", "**/*.snapshot"]),
  },
  {
    why: "vendored",
    matches: pathMatcher(["**/vendor/**", "**/vendored/**", "**/node_modules/**", "**/third_party/**"]),
  },
  {
    why: "generated",
    matches: pathMatcher([
      "**/*.min.js",
      "**/*.min.css",
      "**/*.map",
      "**/*.generated.*",
      "**/*.gen.*",
      "**/*_generated.*",
      "**/*.pb.go",
      "**/*_pb2.py",
      "**/*.g.dart",
      "**/__generated__/**",
      "**/generated/**",
    ]),
  },
];

const ATTRIBUTES: Record<string, LeftOut> = { "linguist-generated": "generated", "linguist-vendored": "vendored" };

/** A `.gitattributes` pattern without a folder names a file wherever it is. */
const anywhere = (pattern: string) => (pattern.includes("/") ? pattern : `**/${pattern}`);

/**
 * What the project's own `.gitattributes` says of a file, the way code hosts read it: the last line
 * that names the file decides, and `-linguist-generated` or `=false` unmarks it. A file the project
 * unmarks is reviewed, whatever its name looks like.
 */
function marked(attributes: string | undefined): (path: string) => LeftOut | "reviewed" | undefined {
  const rules: Array<{ matches: (path: string) => boolean; why: LeftOut; set: boolean }> = [];
  for (const line of (attributes ?? "").split("\n")) {
    const [pattern, ...words] = line.trim().split(/\s+/);
    if (!pattern || pattern.startsWith("#")) continue;
    for (const word of words) {
      const [, off, name = "", value] = /^(-)?([\w-]+)(?:=(\w+))?$/.exec(word) ?? [];
      const why = ATTRIBUTES[name];
      if (why === undefined) continue;
      rules.push({ matches: pathMatcher([anywhere(pattern)]), why, set: off === undefined && value !== "false" });
    }
  }
  return (path) => {
    const said = new Map<LeftOut, boolean>();
    for (const rule of rules) if (rule.matches(path)) said.set(rule.why, rule.set);
    const set = [...said].find(([, value]) => value)?.[0];
    return set ?? (said.size > 0 ? "reviewed" : undefined);
  };
}

/**
 * Why a file is left out, or undefined for one a person would read. `attributes` is the text of the
 * project's `.gitattributes`, and `ignore` holds patterns of the project's own.
 */
export function leftOutBy(
  attributes: string | undefined,
  ignore: readonly string[] = [],
): (path: string) => LeftOut | undefined {
  const ignored = pathMatcher(ignore);
  const said = marked(attributes);
  return (path) => {
    if (ignored(path)) return "ignored";
    const mark = said(path);
    if (mark === "reviewed") return undefined;
    return mark ?? KINDS.find((kind) => kind.matches(path))?.why;
  };
}

export interface Reviewed {
  /** The changes a reviewer reads, in the order the branch lists them. */
  kept: Change[];
  /** What it isn't handed, each with why. */
  dropped: Array<{ path: string; why: LeftOut }>;
  /** Lines added and removed in the files kept. */
  changedLines: number;
}

/** `ignore` holds the project's own patterns, from `review.ignore`. */
export function filterChanges(comparison: Comparison, ignore: readonly string[]): Reviewed {
  const leftOut = leftOutBy(comparison.after(".gitattributes"), ignore);
  const kept: Change[] = [];
  const dropped: Reviewed["dropped"] = [];
  let lines = 0;
  for (const change of comparison.changes) {
    const why = leftOut(change.path);
    if (why !== undefined) {
      dropped.push({ path: change.path, why });
      continue;
    }
    kept.push(change);
    lines += changedLines(comparison.patch(change.path) ?? "");
  }
  return { kept, dropped, changedLines: lines };
}

export interface Depth {
  depth: ReviewDepth;
  /** Why, for the reviewer and for the person who reads its result. */
  why: string;
}

/** Full for a large change or one to a path the project calls sensitive, light otherwise (M2/TD-12). */
export function depthOf(reviewed: Reviewed, settings: { fullAbove: number; sensitivePaths: readonly string[] }): Depth {
  const sensitive = pathMatcher(settings.sensitivePaths, { ignoreCase: true });
  const touched = reviewed.kept
    .flatMap((change) => (change.from === undefined ? [change.path] : [change.path, change.from]))
    .find(sensitive);
  const size = `${reviewed.changedLines} changed ${reviewed.changedLines === 1 ? "line" : "lines"}`;
  if (touched !== undefined) return { depth: "full", why: `it changes \`${touched}\`, a sensitive path` };
  if (reviewed.changedLines > settings.fullAbove) {
    return { depth: "full", why: `${size}, more than ${settings.fullAbove}` };
  }
  return { depth: "light", why: `${size}, none on a sensitive path` };
}

const WORDS: Record<LeftOut, string> = {
  lockfile: "a lockfile",
  generated: "generated",
  snapshot: "a snapshot",
  vendored: "vendored code",
  ignored: "left out by the project's settings",
};

/**
 * The file a reviewer is handed: each kept file's diff, a deleted file by its name alone, and the
 * names of the files left out, so that it knows they changed.
 */
export function renderDiff(comparison: Comparison, reviewed: Reviewed): string {
  const parts: string[] = [];
  for (const change of reviewed.kept) {
    const patch = comparison.patch(change.path);
    if (change.kind === "deleted") {
      parts.push(`Deleted: ${change.path} (${changedLines(patch ?? "")} lines)`);
    } else if (patch === undefined) {
      const moved = change.from === undefined ? "" : `, moved from ${change.from}`;
      parts.push(`Changed, with no text to show: ${change.path}${moved}`);
    } else {
      parts.push(patch);
    }
  }
  if (reviewed.dropped.length > 0) {
    parts.push(
      [
        "Changed too, and left out of this review:",
        ...reviewed.dropped.map((each) => `  ${each.path} (${WORDS[each.why]})`),
      ].join("\n"),
    );
  }
  return `${parts.join("\n\n")}\n`;
}

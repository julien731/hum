// Agents copy the comments they find, so one comment that cites an ID brings more.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../helpers.js";

/**
 * Comments, and what can hold the start of one without being one: strings, templates and regular
 * expressions. A `/` only starts a regular expression where a value can start; elsewhere it divides.
 */
const TOKENS = new RegExp(
  [
    /(?<comment>\/\/.*|\/\*[\s\S]*?\*\/)/,
    /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/,
    /(?<=(?:^|[(,=:[!&|?{};>]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//,
  ]
    .map((part) => part.source)
    .join("|"),
  "gm",
);

function comments(source: string): Array<{ line: number; text: string }> {
  return [...source.matchAll(TOKENS)].flatMap((match) => {
    const comment = match.groups?.comment;
    if (comment === undefined) return [];
    const first = source.slice(0, match.index).split("\n").length;
    return comment.split("\n").map((text, index) => ({ line: first + index, text }));
  });
}

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

/** The keys of Hum's own specs, which its work items start with. Other IDs, such as a fixture's, are data. */
const keys = readdirSync(join(repoRoot, "hum/specs")).flatMap((feature) => {
  const spec = readFileSync(join(repoRoot, "hum/specs", feature, "spec.md"), "utf8");
  return /^key: (\S+)$/m.exec(spec)?.[1] ?? [];
});

/** An entry as a spec or an issue body writes it, `**AC-1.`, shows a format and cites nothing. */
const CITATION = new RegExp(
  `(?<!\\*\\*)\\b(?:(?:${keys.join("|")})-\\d+|AC-\\d+|(?<!\\b(?:${keys.join("|")})/)(?:BR|TD|OQ)-\\d+)\\b|(?<!\\w)#\\d+\\b`,
  "g",
);

function citations(source: string): string[] {
  return comments(source).flatMap(({ line, text }) =>
    [...text.matchAll(CITATION)].map(([citation]) => `${line}: ${citation}`),
  );
}

describe("comments cite no work item, criterion or pull request, and no rule without its spec's key", () => {
  it("catches each kind in a comment, and none in a string", () => {
    const source = readFileSync(join(repoRoot, "test/comments/fixtures/cites-ids.ts"), "utf8");
    expect(citations(source)).toEqual(["1: M1-4", "1: BR-5", "4: TD-9", "4: OQ-1", "5: AC-3", "9: #25", "14: BR-3"]);
  });

  it("finds none under src/", () => {
    const found = sources(join(repoRoot, "src")).flatMap((path) =>
      citations(readFileSync(path, "utf8")).map((citation) => `${relative(repoRoot, path)}:${citation}`),
    );
    expect(found).toEqual([]);
  });
});

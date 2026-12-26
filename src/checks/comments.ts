// The comment check (M2/TD-18). A comment that cites a work item, an acceptance criterion or a pull
// request ages with them, and a rule's number without its spec's key can point at another spec's
// rule. Agents copy the comments they find, so one of these brings more. Only the comment lines an
// item added are read.

import type { Comparison } from "./comparison.js";
import type { Finding } from "./findings.js";
import { scan, syntaxOf } from "./source.js";

const KINDS = {
  pullRequestLink: /https?:\/\/[^\s)>\]]+\/(?:pull|pulls|merge_requests|pull-requests)\/\d+/,
  specPath: /\bhum\/specs\/[\w./-]*/,
  criterion: /\bAC-\d+\b/,
  // `M2/BR-1` names its spec. The key is 1 to 10 capitals or digits, as in a spec's frontmatter.
  bareRule: /(?<!\b[A-Z][A-Z0-9]{0,9}\/)\b(?:BR|TD|OQ)-\d+\b/,
  pullRequest: /(?<![\w&])#\d+\b/,
} as const;

type Kind = keyof typeof KINDS | "item";

const WORDS: Record<Kind, (cited: string) => string> = {
  item: (cited) => `a comment cites the work item ${cited}`,
  pullRequestLink: (cited) => `a comment links to a pull request: ${cited}`,
  specPath: (cited) => `a comment points into the specs: ${cited}`,
  criterion: (cited) => `a comment cites the acceptance criterion ${cited}`,
  bareRule: (cited) => `a comment cites ${cited} without its spec's key`,
  pullRequest: (cited) => `a comment cites ${cited}`,
};

/** One expression for every kind, so that a link isn't also read as the number it ends with. */
function citations(itemIds: readonly string[]): RegExp {
  const kinds: Array<[Kind, string]> = Object.entries(KINDS).map(([kind, pattern]) => [kind as Kind, pattern.source]);
  if (itemIds.length > 0) {
    const ids = itemIds.map((id) => id.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");
    kinds.splice(2, 0, ["item", `(?<![\\w-])(?:${ids})(?![\\w-])`]);
  }
  return new RegExp(kinds.map(([kind, source]) => `(?<${kind}>${source})`).join("|"), "g");
}

/**
 * What the comment lines the branch added cite. `itemIds` are the IDs of the project's work items,
 * so the match is exact. A file of a kind Hum doesn't know is skipped.
 */
export function checkComments(comparison: Comparison, itemIds: readonly string[]): Finding[] {
  const cited = citations(itemIds);
  const findings: Finding[] = [];
  for (const change of comparison.changes) {
    const syntax = change.kind === "deleted" ? undefined : syntaxOf(change.path);
    const text = syntax && comparison.after(change.path);
    if (!syntax || text === undefined) continue;
    const lines = scan(text, syntax);
    for (const line of comparison.addedLines(change.path)) {
      const comment = lines[line - 1]?.comment ?? "";
      for (const match of comment.matchAll(cited)) {
        const kind = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0] as Kind;
        findings.push({
          check: "comments",
          path: change.path,
          line,
          subject: match[0],
          message: WORDS[kind](match[0]),
        });
      }
    }
  }
  return findings;
}

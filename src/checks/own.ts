// The two checks Hum runs itself after the project's own: the guard on tests and the comment check.
// Both read the branch against where it left the default branch, and both let a finding stand when
// the evidence explains it.

import { checkComments } from "./comments.js";
import type { Comparison } from "./comparison.js";
import { describeFinding, deviationEntries, type Finding, isExplained } from "./findings.js";
import { pathMatcher } from "./glob.js";
import { guardTests } from "./tests-guard.js";

export const GUARD_ON_TESTS = "The guard on tests";
export const COMMENT_CHECK = "The comment check";

export interface OwnCheck {
  name: string;
  /** What it found that the evidence doesn't explain. */
  findings: Finding[];
  /** How many findings the evidence explains. */
  explained: number;
}

export interface OwnSettings {
  /** The patterns of the project's test files. */
  tests: readonly string[];
  /** False when the project turned the comment check off. */
  comments: boolean;
  /** The IDs of the project's work items, which a comment mustn't cite. */
  itemIds: readonly string[];
}

/** `deviations` is the text of the evidence's Deviations section, empty when there is no evidence yet. */
export function runOwnChecks(comparison: Comparison, settings: OwnSettings, deviations: string): OwnCheck[] {
  const entries = deviationEntries(deviations);
  const sorted = (name: string, found: Finding[]): OwnCheck => {
    const findings = found.filter((finding) => !isExplained(finding, entries));
    return { name, findings, explained: found.length - findings.length };
  };
  return [
    sorted(GUARD_ON_TESTS, guardTests(comparison, pathMatcher(settings.tests))),
    ...(settings.comments ? [sorted(COMMENT_CHECK, checkComments(comparison, settings.itemIds))] : []),
  ];
}

const FIX = {
  [GUARD_ON_TESTS]:
    "A test that guards behaviour stays, and stays as strict. Put back what was lost, or say why it goes",
  [COMMENT_CHECK]:
    "A comment says what the code can't, not which item, criterion or pull request it came from. Take these out, or say why one stays",
} as const;

/** What a check found, with how to answer it. */
export function describeOwnCheck(check: OwnCheck): string[] {
  if (check.findings.length === 0) return [];
  const fix = FIX[check.name as keyof typeof FIX];
  return [
    `${check.name} found:`,
    ...check.findings.map((finding) => `  ${describeFinding(finding)}`),
    `${fix} under "## Deviations" in the evidence, in an entry that names the file and ${
      check.name === GUARD_ON_TESTS ? "repeats what its line here has in quotes or backticks" : "what the comment cites"
    }.`,
  ];
}

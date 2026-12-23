// What the guard on tests and the comment check report, and how the evidence lets one stand: an entry
// under Deviations that names the file and what was found. The final review rules on the reason.

export interface Finding {
  check: "tests" | "comments";
  /** From the project's root. */
  path: string;
  /** In the file as the branch holds it, when the finding has a place there. */
  line?: number;
  /** What an explanation has to name besides the file: a test's name, or what a comment cites. */
  subject?: string;
  /** What was found, as the end of a sentence about the file. */
  message: string;
}

const ITEM_START = /^\s{0,3}(?:[-*+]|\d+[.)])\s+/;

/** The entries of a Deviations section: its list items, and its paragraphs outside a list. */
export function deviationEntries(deviations: string): string[] {
  const entries: string[] = [];
  let open = false;
  for (const line of deviations.replace(/\r\n/g, "\n").split("\n")) {
    if (line.trim() === "") {
      open = false;
    } else if (open && !ITEM_START.test(line)) {
      entries[entries.length - 1] += `\n${line}`;
    } else {
      entries.push(line);
      open = true;
    }
  }
  return entries;
}

export function isExplained(finding: Finding, entries: readonly string[]): boolean {
  return entries.some(
    (entry) => entry.includes(finding.path) && (finding.subject === undefined || entry.includes(finding.subject)),
  );
}

export function describeFinding(finding: Finding): string {
  const where = finding.line === undefined ? finding.path : `${finding.path}:${finding.line}`;
  return `${where}: ${finding.message}`;
}

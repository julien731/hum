// What the guard on tests and the comment check report, and how the evidence lets one stand: an entry
// under Deviations that names the file and what was found. The final review rules on the reason.
// An entry only speaks for what it names: one about a test says nothing of another test in the same
// file, or of a suite skipped there.

export interface Finding {
  check: "tests" | "comments";
  /** From the project's root. */
  path: string;
  /** In the file as the branch holds it, when the finding has a place there. */
  line?: number;
  /**
   * What an explanation has to name besides the file. The guard on tests gives a test's name, or the
   * words its message has in backticks, and an explanation repeats them in quotes or backticks. The
   * comment check gives what the comment cites.
   */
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

const QUOTES = [
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["“", "”"],
  ["‘", "’"],
] as const;

/** An entry may be wrapped anywhere a space is. */
const unwrapped = (text: string) => text.replace(/\s+/g, " ");

/** Whether `entry` holds `text` by itself, and not as a part of a longer path or word. */
function standsAlone(entry: string, text: string): boolean {
  const literal = text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  return new RegExp(`(?<![\\w./-])${literal}(?![\\w/-]|\\.\\w)`).test(entry);
}

export function isExplained(finding: Finding, entries: readonly string[]): boolean {
  const subject = finding.subject === undefined ? undefined : unwrapped(finding.subject);
  return entries.map(unwrapped).some((entry) => {
    if (!standsAlone(entry, finding.path)) return false;
    if (subject === undefined) return true;
    // A test's name is free text, and may start or end another's: only quotes say where it ends.
    if (finding.check === "tests") return QUOTES.some(([open, close]) => entry.includes(open + subject + close));
    return standsAlone(entry, subject);
  });
}

export function describeFinding(finding: Finding): string {
  const where = finding.line === undefined ? finding.path : `${finding.path}:${finding.line}`;
  return `${where}: ${finding.message}`;
}

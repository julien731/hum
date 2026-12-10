// Line-oriented reading of Hum's Markdown files. Hum's formats only need frontmatter, `##` headings,
// top-level list items and fenced code blocks, so a full Markdown parser isn't needed.

export interface Line {
  /** 1-based line number in the file. */
  number: number;
  text: string;
  /** True for lines inside a fenced code block, including the fences themselves. */
  inFence: boolean;
  /** Set on a fence line: the opening one with its info string (such as `yaml`), or the closing one. */
  fence?: { kind: "open"; info: string } | { kind: "close" } | undefined;
}

export interface MarkdownFile {
  /** The frontmatter's YAML text, without the `---` lines, or undefined if there is none. */
  frontmatter: string | undefined;
  /** Line number of the first frontmatter line. */
  frontmatterLine: number;
  /** Every line after the frontmatter. */
  body: Line[];
}

// CommonMark fences: at least three backticks or tildes, indented by up to three spaces. A block
// closes on a fence of the same character that is at least as long, with nothing after it.
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/** Marks which lines are inside fenced code blocks. `first` is the line number of `lines[0]`. */
export function scanFences(lines: readonly string[], first = 1): Line[] {
  const result: Line[] = [];
  let open: string | undefined;
  for (const [index, text] of lines.entries()) {
    const number = first + index;
    if (open === undefined) {
      const match = FENCE_OPEN.exec(text);
      const marker = match?.[1] ?? "";
      const info = (match?.[2] ?? "").trim();
      // A backtick fence's info string can't contain a backtick.
      if (match && !(marker.startsWith("`") && info.includes("`"))) {
        open = marker;
        result.push({ number, text, inFence: true, fence: { kind: "open", info } });
      } else {
        result.push({ number, text, inFence: false });
      }
      continue;
    }
    const close = FENCE_CLOSE.exec(text)?.[1];
    const closes = close !== undefined && close[0] === open[0] && close.length >= open.length;
    if (closes) open = undefined;
    result.push({ number, text, inFence: true, ...(closes ? { fence: { kind: "close" as const } } : {}) });
  }
  return result;
}

export function readMarkdown(text: string): MarkdownFile {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  let frontmatter: string | undefined;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      frontmatter = lines.slice(1, end).join("\n");
      start = end + 1;
    }
  }
  return { frontmatter, frontmatterLine: 2, body: scanFences(lines.slice(start), start + 1) };
}

/** An entry with an ID in bold at the start of a top-level list item: `- **BR-1. Title.** Text`. */
export interface IdEntry {
  id: string;
  title: string;
  text: string;
  line: number;
}

/** Matches `- **<ID>.** text` and `- **<ID>. Title.** text`. */
export function matchIdEntry(line: Line, idPattern: string): IdEntry | undefined {
  if (line.inFence) return undefined;
  const match = new RegExp(`^- \\*\\*(${idPattern})\\.\\s*(.*?)\\*\\*\\s*(.*)$`).exec(line.text);
  if (!match) return undefined;
  return {
    id: match[1] ?? "",
    title: (match[2] ?? "").replace(/[.:]$/, "").trim(),
    text: (match[3] ?? "").trim(),
    line: line.number,
  };
}

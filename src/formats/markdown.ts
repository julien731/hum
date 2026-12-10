// Line-oriented reading of Hum's Markdown files. Hum's formats only need frontmatter, `##` headings,
// top-level list items and fenced code blocks, so a full Markdown parser isn't needed.

export interface Line {
  /** 1-based line number in the file. */
  number: number;
  text: string;
  /** True for lines inside a fenced code block, including the fences themselves. */
  inFence: boolean;
}

export interface MarkdownFile {
  /** The frontmatter's YAML text, without the `---` lines, or undefined if there is none. */
  frontmatter: string | undefined;
  /** Line number of the first frontmatter line. */
  frontmatterLine: number;
  /** Every line after the frontmatter. */
  body: Line[];
}

const FENCE = /^\s*(```|~~~)/;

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
  const body: Line[] = [];
  let fence: string | undefined;
  for (let i = start; i < lines.length; i++) {
    const text = lines[i] ?? "";
    const marker = FENCE.exec(text)?.[1];
    if (fence === undefined && marker) {
      fence = marker;
      body.push({ number: i + 1, text, inFence: true });
    } else if (fence !== undefined) {
      if (marker === fence && text.trim() === fence) fence = undefined;
      body.push({ number: i + 1, text, inFence: true });
    } else {
      body.push({ number: i + 1, text, inFence: false });
    }
  }
  return { frontmatter, frontmatterLine: 2, body };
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

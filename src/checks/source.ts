// Tells the comments of a source file from its code, by the file's extension. It isn't a parser: it
// knows how each language opens and closes a comment and a string, which is enough to say on which
// lines someone wrote a comment, and to read the code without them.

interface Quote {
  open: string;
  close: string;
  /** The text may run over several lines. Any other ends with its line, closed or not. */
  multiline?: boolean;
}

export interface Syntax {
  /** What starts a comment that ends with its line. */
  line: readonly string[];
  /** What opens and closes a comment that can span lines. */
  block: ReadonlyArray<readonly [open: string, close: string]>;
  /** Text in which nothing is a comment. Longer openers come first. */
  strings: readonly Quote[];
  /** A line comment only starts at the start of a word, as `#` does in a shell. */
  atWordStart?: boolean;
  /** Regular expressions written between slashes, which can hold a quote or two slashes. */
  slashPatterns?: boolean;
  /** A text over several lines that opens its line documents the code, as in Python. */
  docstrings?: boolean;
}

const QUOTES: readonly Quote[] = [
  { open: '"', close: '"' },
  { open: "'", close: "'" },
];
const TRIPLE: Quote = { open: '"""', close: '"""', multiline: true };
const BACKTICK: Quote = { open: "`", close: "`", multiline: true };
const SLASHES = { line: ["//"], block: [["/*", "*/"]] } as const;

const C_LIKE: Syntax = { ...SLASHES, strings: [TRIPLE, ...QUOTES] };
const JAVASCRIPT: Syntax = { ...SLASHES, strings: [...QUOTES, BACKTICK], slashPatterns: true };
const GO: Syntax = { ...SLASHES, strings: [...QUOTES, BACKTICK] };
// A single quote also starts a lifetime, which nothing closes.
const RUST: Syntax = { ...SLASHES, strings: [{ open: '"', close: '"' }] };
const PHP: Syntax = { line: ["//", "#"], block: [["/*", "*/"]], strings: QUOTES };
const PYTHON: Syntax = {
  line: ["#"],
  block: [],
  strings: [TRIPLE, { open: "'''", close: "'''", multiline: true }, ...QUOTES],
  docstrings: true,
};
const HASH: Syntax = { line: ["#"], block: [], strings: QUOTES, atWordStart: true };
const SQL: Syntax = { line: ["--"], block: [["/*", "*/"]], strings: QUOTES };
const LUA: Syntax = { line: ["--"], block: [["--[[", "]]"]], strings: QUOTES };
const MARKUP: Syntax = { line: [], block: [["<!--", "-->"]], strings: [] };
const CSS: Syntax = { line: [], block: [["/*", "*/"]], strings: QUOTES };

const BY_EXTENSION: Readonly<Record<string, Syntax>> = {
  ...Object.fromEntries(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].map((name) => [name, JAVASCRIPT])),
  ...Object.fromEntries(
    [
      ["java", "kt", "kts", "scala", "groovy", "gradle", "swift", "dart", "cs"],
      ["c", "h", "cc", "cpp", "cxx", "hpp", "m", "mm", "proto", "scss", "less"],
    ]
      .flat()
      .map((name) => [name, C_LIKE]),
  ),
  go: GO,
  rs: RUST,
  php: PHP,
  py: PYTHON,
  pyi: PYTHON,
  ...Object.fromEntries(
    ["rb", "rake", "sh", "bash", "zsh", "yml", "yaml", "toml", "pl", "ex", "exs", "r", "tf"].map((name) => [
      name,
      HASH,
    ]),
  ),
  sql: SQL,
  lua: LUA,
  html: MARKUP,
  htm: MARKUP,
  xml: MARKUP,
  css: CSS,
};

const BY_NAME: Readonly<Record<string, Syntax>> = { Dockerfile: HASH, Makefile: HASH, Gemfile: HASH, Rakefile: HASH };

/** How a file writes its comments. Undefined for a kind of file Hum doesn't know. */
export function syntaxOf(path: string): Syntax | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return BY_NAME[name] ?? (dot <= 0 ? undefined : BY_EXTENSION[name.slice(dot + 1).toLowerCase()]);
}

export interface ScannedLine {
  /** The line without its comments. Strings are kept. */
  code: string;
  /** `code` with what its strings and regular expressions hold blanked, character for character. */
  bare: string;
  /** The comments on the line, with what opens and closes them. Empty when it has none. */
  comment: string;
  /** The line starts inside a string that an earlier line opened. */
  held: boolean;
}

/** After one of these, a slash opens a regular expression. After anything else, it divides. */
const BEFORE_PATTERN =
  /(?:^|[(,=:[!&|?{};+\-*%~^]|=>|\b(?:return|typeof|case|in|of|void|delete|throw|do|else|yield|await))\s*$/;

/** The end of a regular expression that starts at `from`, or undefined when the line holds none. */
function patternEnd(text: string, from: number): number | undefined {
  let inClass = false;
  for (let at = from + 1; at < text.length; at++) {
    const char = text[at];
    if (char === "\n") return undefined;
    if (char === "\\") at++;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) return at + 1;
  }
  return undefined;
}

type State =
  | { in: "code" }
  | { in: "line-comment" }
  | { in: "block-comment"; close: string }
  | { in: "string"; close: string; multiline: boolean };

interface Scanner {
  source: string;
  syntax: Syntax;
  at: number;
  state: State;
  current: ScannedLine;
  lines: ScannedLine[];
}

function write(scanner: Scanner, code: string, held = false): void {
  scanner.current.code += code;
  scanner.current.bare += held ? " ".repeat(code.length) : code;
}

function newLine(scanner: Scanner): void {
  const { state } = scanner;
  if (state.in === "line-comment" || (state.in === "string" && !state.multiline)) scanner.state = { in: "code" };
  scanner.current = { code: "", bare: "", comment: "", held: scanner.state.in === "string" };
  scanner.lines.push(scanner.current);
  scanner.at++;
}

function inComment(scanner: Scanner, char: string, close: string | undefined): void {
  const closes = close !== undefined && scanner.source.startsWith(close, scanner.at);
  scanner.current.comment += closes ? close : char;
  scanner.at += closes ? close.length : 1;
  if (closes) scanner.state = { in: "code" };
}

function inString(scanner: Scanner, char: string, close: string): void {
  const { source, at } = scanner;
  if (char === "\\" && source[at + 1] !== undefined && source[at + 1] !== "\n") {
    write(scanner, source.slice(at, at + 2), true);
    scanner.at += 2;
    return;
  }
  const closes = source.startsWith(close, at);
  write(scanner, closes ? close : char, !closes);
  scanner.at += closes ? close.length : 1;
  if (closes) scanner.state = { in: "code" };
}

/** Starts a comment when one opens here. */
function opensComment(scanner: Scanner): boolean {
  const { source, syntax, at } = scanner;
  const block = syntax.block.find(([open]) => source.startsWith(open, at));
  const wordStart = at === 0 || /\s/.test(source[at - 1] ?? "");
  const line = syntax.line.find((open) => source.startsWith(open, at) && (!syntax.atWordStart || wordStart));
  const opened = block?.[0] ?? line;
  if (opened === undefined) return false;
  scanner.current.comment += opened;
  scanner.at += opened.length;
  scanner.state = block ? { in: "block-comment", close: block[1] } : { in: "line-comment" };
  return true;
}

/** Starts a string when one opens here, or the text that documents the code. */
function opensString(scanner: Scanner): boolean {
  const { source, syntax, at, current } = scanner;
  const quote = syntax.strings.find(({ open }) => source.startsWith(open, at));
  if (!quote) return false;
  const documents = syntax.docstrings && quote.multiline && /^\s*[A-Za-z]{0,2}$/.test(current.code);
  if (documents) {
    current.comment += quote.open;
    scanner.state = { in: "block-comment", close: quote.close };
  } else {
    write(scanner, quote.open);
    scanner.state = { in: "string", close: quote.close, multiline: quote.multiline ?? false };
  }
  scanner.at += quote.open.length;
  return true;
}

/** Takes a regular expression whole when one starts here. */
function takesPattern(scanner: Scanner, char: string): boolean {
  const { source, syntax, at, current } = scanner;
  if (!syntax.slashPatterns || char !== "/" || !BEFORE_PATTERN.test(current.code)) return false;
  const end = patternEnd(source, at);
  if (end === undefined) return false;
  write(scanner, "/");
  write(scanner, source.slice(at + 1, end - 1), true);
  write(scanner, "/");
  scanner.at = end;
  return true;
}

/** Splits a file into its lines, each as its code and its comments. */
export function scan(text: string, syntax: Syntax): ScannedLine[] {
  const current: ScannedLine = { code: "", bare: "", comment: "", held: false };
  const scanner: Scanner = {
    source: text.replace(/\r\n?/g, "\n"),
    syntax,
    at: 0,
    state: { in: "code" },
    current,
    lines: [current],
  };
  while (scanner.at < scanner.source.length) {
    const char = scanner.source[scanner.at] ?? "";
    const { state } = scanner;
    if (char === "\n") newLine(scanner);
    else if (state.in === "line-comment") inComment(scanner, char, undefined);
    else if (state.in === "block-comment") inComment(scanner, char, state.close);
    else if (state.in === "string") inString(scanner, char, state.close);
    else if (!opensComment(scanner) && !opensString(scanner) && !takesPattern(scanner, char)) {
      write(scanner, char);
      scanner.at++;
    }
  }
  return scanner.lines;
}

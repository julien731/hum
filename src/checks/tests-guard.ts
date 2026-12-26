// The guard on tests (M2/TD-13): a test that is deleted, skipped or left with fewer assertions can
// make a failing build pass. The guard compares an item's branch with its base and reports each of
// these. It reads tests by their shape, language by language, and judges none of them: what it
// reports stands when the evidence explains it, and the final review rules on the explanation.

import type { Change, ChangeKind, Comparison } from "./comparison.js";
import type { Finding } from "./findings.js";
import type { PathMatcher } from "./glob.js";
import { type ScannedLine, scan, syntaxOf } from "./source.js";

interface Declaration {
  /** Matches where a test case is declared, with its name in the group `name`. */
  pattern: RegExp;
  /** Matches the start of a declaration that skips its own case, such as `it.skip(`. */
  skips?: RegExp;
  /**
   * What holds the case's body: the brackets the declaration opens, the first braces after it, or
   * the lines indented under it.
   */
  body: "brackets" | "braces" | "indent";
}

interface TestLanguage {
  declarations: readonly Declaration[];
  /** A decorator, an annotation or an attribute that skips the case declared around it or after it. */
  skipAbove?: RegExp;
  /** Skips a whole suite, or the case it is called in. */
  skipInside?: RegExp;
  /** Marks a case or a suite to run alone: the runner leaves the others out, in every file with some. */
  exclusive?: RegExp;
  /** Tells, in a skip as it is written, one that depends on a condition: the case may still run. */
  conditional?: RegExp;
  assertion: RegExp;
}

const NAME = /(?<quote>["'`])(?<name>(?:\\.|(?!\k<quote>)[^\\])*)\k<quote>/.source;
const BALANCED = /\((?:[^()"]|"(?:\\.|[^"\\])*")*\)/.source;

const JAVASCRIPT: TestLanguage = {
  declarations: [
    {
      // Between the function and its name, `it.each` takes a table: in brackets, or as a template.
      pattern: new RegExp(
        `(?<![.\\w$])[xf]?(?:it|test|specify)(?:\\.(?!describe\\b)\\w+)*(?:\\s*\\((?:[^()]|\\([^()]*\\))*\\)|\\s*\`[^\`]*\`)?\\s*\\(\\s*${NAME}`,
        "g",
      ),
      skips: /^(?:x|\w+(?:\.\w+)*\.(?:skip|skipIf|runIf|todo|fixme|fails|failing)\b)/,
      body: "brackets",
    },
  ],
  skipInside:
    /(?<![.\w$])(?:x(?:describe|context)|(?:describe|context|suite|test\.describe)(?:\.\w+)*\.(?:skip|skipIf|runIf|todo|fixme)(?:\.\w+)*(?:\s*\((?:[^()]|\([^()]*\))*\)(?=\s*\()|\s*`[^`]*`)?)\s*\(|(?<![.\w$])(?:it|test)\.(?:skip|fixme|fail)\s*\((?!\s*["'`])|\b(?:this|ctx|t)\.skip\s*\(/g,
  exclusive:
    /(?<![.\w$])(?:f(?:it|describe)|(?:it|test|specify|describe|context|suite)(?:\.\w+)*\.only(?:\.\w+)*)\s*[(`]/g,
  conditional: /\.(?:skipIf|runIf)\b/,
  assertion: /(?<![.\w$])(?:expect|assert|expectTypeOf|assertType)(?:\.\w+)*\s*[(<]|\.should\b/g,
};

const PYTHON: TestLanguage = {
  declarations: [{ pattern: /^[ \t]*(?:async[ \t]+)?def[ \t]+(?<name>test\w*)[ \t]*\(/gm, body: "indent" }],
  skipAbove:
    /^[ \t]*@(?:pytest\.mark\.(?:skip|skipif|xfail)|unittest\.(?:skip|skipIf|skipUnless|expectedFailure)|skip(?:If|Unless)?|expectedFailure)\b/gm,
  skipInside: /\b(?:pytest\.(?:skip|xfail)|self\.skipTest)\s*\(/g,
  conditional: /\b(?:skipif|skipIf|skipUnless)\b/,
  assertion: /^[ \t]*assert\b|\bself\.assert\w+\s*\(|\bpytest\.(?:raises|warns)\s*\(/gm,
};

const GO: TestLanguage = {
  declarations: [
    { pattern: /^func\s+(?<name>(?:Test|Benchmark|Fuzz)\w*)\s*\(/gm, body: "braces" },
    { pattern: /\b[tb]\.Run\(\s*"(?<name>(?:\\.|[^"\\])*)"/g, body: "brackets" },
  ],
  skipInside: /\b[tbf]\.Skip(?:f|Now)?\s*\(/g,
  assertion: /\b[tbf]\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:assert|require)\.\w+\s*\(/g,
};

const RUBY: TestLanguage = {
  declarations: [
    {
      pattern: new RegExp(`^[ \\t]*[xf]?(?:it|specify|scenario|example|test)[ \\t]*\\(?[ \\t]*${NAME}`, "gm"),
      skips: /^\s*x/,
      body: "indent",
    },
    { pattern: /^[ \t]*def[ \t]+(?<name>test_\w+)/gm, body: "indent" },
  ],
  skipInside: /^[ \t]*(?:skip|pending)\b|^[ \t]*x(?:describe|context|feature)\b/gm,
  exclusive:
    /^[ \t]*f(?:describe|context|feature)\b|^[ \t]*f(?:it|specify|scenario|example)\b(?=[ \t]*\(?[ \t]*["'])/gm,
  assertion: /\bexpect\s*[({]|\b(?:assert|refute)\w*\b|\.should(?:_not)?\b|\.must_\w+/g,
};

const JVM: TestLanguage = {
  declarations: [
    {
      // The annotation, any others after it, then the method: its name is the last word before `(`.
      pattern: new RegExp(
        `@(?:Test|ParameterizedTest|RepeatedTest|TestFactory)\\b(?:\\s*${BALANCED})?(?:\\s*@\\w+(?:\\.\\w+)*(?:\\s*${BALANCED})?)*[^;{}()@]*?(?<name>\`[^\`\\n]+\`|\\w+)\\s*\\(`,
        "g",
      ),
      body: "braces",
    },
  ],
  skipAbove: /@(?:Disabled|Ignore)\b/g,
  assertion: /\b(?:assert\w*|verify|expect\w*|fail)\s*\(|\bAssert(?:ions)?\.\w+\s*\(|\bshould\w*\b/g,
};

const RUST: TestLanguage = {
  declarations: [
    {
      pattern:
        /#\[(?:\w+::)*test\b[^\]]*\](?:\s*#\[[^\]]*\])*\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(?<name>\w+)/g,
      body: "braces",
    },
  ],
  skipAbove: /#\[ignore\b[^\]]*\]/g,
  assertion: /\b(?:debug_)?assert(?:_eq|_ne|_matches)?!/g,
};

const LANGUAGES: Readonly<Record<string, TestLanguage>> = {
  ...Object.fromEntries(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].map((name) => [name, JAVASCRIPT])),
  py: PYTHON,
  go: GO,
  rb: RUBY,
  java: JVM,
  kt: JVM,
  kts: JVM,
  rs: RUST,
};

function languageOf(path: string): TestLanguage | undefined {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? undefined : LANGUAGES[path.slice(dot + 1).toLowerCase()];
}

interface Case {
  name: string;
  skipped: boolean;
  assertions: number;
  /** The skip of the suite the case sits in, as it is written. */
  under?: string;
  /** The case's own skip, as it is written, when it depends on a condition. */
  on?: string;
}

/** What a test file holds, as far as the guard reads it. */
interface Tests {
  cases: Case[];
  /** Assertions above the first case: in what the cases share. */
  shared: number;
  /** Skips that sit on no case, as they are written. */
  skips: string[];
  /** What marks a case or a suite to run alone, as it is written. */
  exclusive: string[];
}

const NO_TESTS: Tests = { cases: [], shared: 0, skips: [], exclusive: [] };

interface Declared {
  start: number;
  /** Where the declaration ends, after the case's name. */
  end: number;
  /** Where the case's body ends. */
  closes: number;
  found: Case;
}

/** The cases a file declares, in the order written. One that starts inside a string is text, not a test. */
function declaredIn(language: TestLanguage, code: string, text: Bare): Declared[] {
  const { bare } = text;
  const spans = new Map<number, Declared>();
  for (const { pattern, skips, body } of language.declarations) {
    for (const match of code.matchAll(pattern)) {
      const start = match.index + match[0].search(/\S/);
      if (bare[start] !== code[start] || spans.has(match.index)) continue;
      const name = match.groups?.name ?? "";
      const written = match[0].trim();
      const skipped = skips?.test(written) ?? false;
      const found: Case = { name, skipped, assertions: 0 };
      // Both patterns that can skip end with the name between its quotes.
      if (skipped && language.conditional?.test(written)) found.on = inOneLine(written.slice(0, -name.length - 2));
      const end = match.index + match[0].length;
      spans.set(match.index, { start: match.index, end, closes: bodyEnd[body](text, match.index, end), found });
    }
  }
  return [...spans.values()].sort((a, b) => a.start - b.start);
}

/** Without the bracket that opens what follows. */
const inOneLine = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*[(`]$/, "");

const matches = (pattern: RegExp | undefined, text: string) => (pattern ? [...text.matchAll(pattern)] : []);

/** What `match` found, with the arguments it is given when a bracket follows it. */
function withArguments(code: string, bare: string, match: RegExpExecArray): string {
  const end = match.index + match[0].length;
  return code.slice(match.index, bare[end] === "(" ? closing(bare, end + 1, "(", ")") + 1 : end);
}

/** Marks a case as skipped by what is written above it. */
function skipFromAbove(found: Case, skip: string, language: TestLanguage): void {
  found.skipped = true;
  if (language.conditional?.test(skip)) found.on = inOneLine(skip);
}

function readTests(text: string, path: string): Tests | undefined {
  const language = languageOf(path);
  const syntax = syntaxOf(path);
  if (!language || !syntax) return undefined;
  const lines = scan(text, syntax);
  const code = lines.map((line) => line.code).join("\n");
  // What a string holds is no code. Only a test's name is read from one, so declarations are
  // looked for in `code`, and everything else where the strings are blanked.
  const stripped = bareOf(lines);
  const { bare } = stripped;
  const declared = declaredIn(language, code, stripped);
  const label = (match: RegExpExecArray) => inOneLine(code.slice(match.index, match.index + match[0].length));

  const tests: Tests = {
    cases: declared.map((each) => each.found),
    shared: 0,
    skips: [],
    exclusive: matches(language.exclusive, bare).map(label),
  };
  for (const match of matches(language.skipAbove, bare)) {
    const target = declared.find((each) => each.end > match.index);
    if (target) skipFromAbove(target.found, withArguments(code, bare, match), language);
    else tests.skips.push(label(match));
  }
  for (const match of matches(language.skipInside, bare)) {
    const skip = label(match);
    tests.skips.push(skip);
    const from = match.index + match[0].length;
    const end = match[0].endsWith("(")
      ? bodyEnd.brackets(stripped, match.index, from)
      : bodyEnd.indent(stripped, match.index, from);
    for (const each of declared.filter(({ start }) => start > match.index && start < end)) each.found.under ??= skip;
  }
  // An assertion after a case's body isn't that case's: a helper nothing calls checks nothing.
  for (const match of bare.matchAll(language.assertion)) {
    const inside = declared.findLast((each) => each.start <= match.index && match.index < each.closes);
    if (inside) inside.found.assertions++;
    else tests.shared++;
  }
  return tests;
}

/** Where the pair of `open` and `close` opened just before `from` closes. */
function closing(bare: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let at = from; at < bare.length; at++) {
    if (bare[at] === open) depth++;
    else if (bare[at] === close && --depth === 0) return at;
  }
  return bare.length;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** A file's code with its strings blanked, and where the lines that start inside a string start. */
interface Bare {
  bare: string;
  held: ReadonlySet<number>;
}

function bareOf(lines: readonly ScannedLine[]): Bare {
  const held = new Set<number>();
  let offset = 0;
  for (const line of lines) {
    if (line.held) held.add(offset);
    offset += line.bare.length + 1;
  }
  return { bare: lines.map((line) => line.bare).join("\n"), held };
}

/** Where what starts at `start` and is declared up to `from` ends, by what holds it. */
const bodyEnd = {
  brackets: ({ bare }: Bare, _start: number, from: number) => closing(bare, from, "(", ")"),
  braces({ bare }: Bare, _start: number, from: number): number {
    const opens = bare.indexOf("{", from);
    return opens === -1 ? bare.length : closing(bare, opens + 1, "{", "}");
  },
  /**
   * With the last of the lines indented under the first one. A signature may close on a line of
   * its own, and a text end on one, both no further in than the first line: neither ends the body.
   */
  indent({ bare, held }: Bare, start: number, from: number): number {
    const own = indentOf(bare.slice(bare.lastIndexOf("\n", start) + 1, from));
    let end = bare.indexOf("\n", bare[from - 1] === "(" ? closing(bare, from, "(", ")") : from);
    while (end !== -1) {
      const next = bare.indexOf("\n", end + 1);
      const line = bare.slice(end + 1, next === -1 ? bare.length : next);
      if (line.trim() !== "" && !held.has(end + 1) && indentOf(line) <= own) return end;
      end = next;
    }
    return bare.length;
  },
};

/**
 * The tests of one side of a file, with the cases a skipped suite holds counted as skipped. A suite
 * whose skip is in `fresh` is left out: the file gained it, which is reported once, for the suite.
 */
function settled(tests: Tests | undefined, fresh: ReadonlySet<string>): Tests | undefined {
  if (!tests) return tests;
  const held = (found: Case) => found.under !== undefined && !fresh.has(found.under);
  return { ...tests, cases: tests.cases.map((found) => ({ ...found, skipped: found.skipped || held(found) })) };
}

function tally<T>(values: readonly T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** The values `before` holds more often than `after`, each once. */
function lost<T>(before: readonly T[], after: readonly T[]): T[] {
  const now = tally(after);
  return [...tally(before)].filter(([value, count]) => count > (now.get(value) ?? 0)).map(([value]) => value);
}

const sum = (tests: Tests | undefined, name: string, of: (found: Case) => number) =>
  (tests?.cases ?? []).filter((found) => found.name === name).reduce((total, found) => total + of(found), 0);
const names = (tests: Tests | undefined) => tests?.cases.map((found) => found.name) ?? [];
const skips = (tests: Tests | undefined, name: string) => sum(tests, name, (found) => Number(found.skipped));
const assertions = (tests: Tests | undefined, name: string) => sum(tests, name, (found) => found.assertions);

/** One side of a test's move from a file to another. */
interface Moved {
  path: string;
  skipped: boolean;
  assertions: number;
}

interface Compared {
  path: string;
  kind: ChangeKind;
  /** Where a file that counts as deleted went. */
  movedTo?: string;
  before: Tests | undefined;
  after: Tests | undefined;
}

const SHARED = "assertions outside its tests";

const readSide = (text: string | undefined, path: string) => (text === undefined ? undefined : readTests(text, path));

/** Both sides of a changed file, when either is a test file. */
function comparedOf(change: Change, comparison: Comparison, isTest: PathMatcher): Compared | undefined {
  const from = change.from ?? change.path;
  if (!isTest(change.path) && !isTest(from)) return undefined;
  const was = change.kind === "added" ? NO_TESTS : readSide(comparison.before(from), from);
  const is = change.kind === "deleted" ? NO_TESTS : readSide(comparison.after(change.path), change.path);
  const before = settled(was, new Set());
  const after = settled(is, new Set(lost(is?.skips ?? [], was?.skips ?? [])));
  // A test file moved to where no runner looks, or to a name Hum can't read tests under, is gone
  // as far as the guard can tell: what it held has to turn up in a file that is still a test.
  const unread = before !== undefined && !after;
  if (change.from !== undefined && isTest(from) && (!isTest(change.path) || unread)) {
    return { path: from, kind: "deleted", movedTo: change.path, before, after: NO_TESTS };
  }
  return { path: change.path, kind: change.kind, before, after };
}

/**
 * A test that left one file for another moved. Each name gained somewhere pays for one lost
 * elsewhere, and is held to what the lost one was: a move is no way to skip a test or empty it.
 */
function arrivalsOf(compared: readonly Compared[]): Map<string, Moved[]> {
  const arrivals = new Map<string, Moved[]>();
  for (const { path, before, after } of compared) {
    for (const name of lost(names(after), names(before))) {
      const here = arrivals.get(name) ?? [];
      here.push({
        path,
        skipped: skips(after, name) > skips(before, name),
        assertions: assertions(after, name) - assertions(before, name),
      });
      arrivals.set(name, here);
    }
  }
  return arrivals;
}

interface Guard {
  arrivals: Map<string, Moved[]>;
  /** Assertions outside any test that files gained: those of a deleted file may have moved there. */
  spare: number;
  /** The files a moved test arrived in. */
  received: Set<string>;
  findings: Finding[];
}

function report(guard: Guard, path: string, message: string, subject?: string): void {
  guard.findings.push({ check: "tests", path, message, ...(subject === undefined ? {} : { subject }) });
}

function reportWeaker(guard: Guard, name: string, left: Moved, arrived: Moved): void {
  guard.received.add(arrived.path);
  const moved = `the test "${name}", moved from \`${left.path}\`,`;
  if (arrived.skipped && !left.skipped) report(guard, arrived.path, `${moved} is now skipped`, name);
  else if (arrived.assertions < left.assertions) {
    const counts = `${left.assertions} before, ${arrived.assertions} now`;
    report(guard, arrived.path, `${moved} has fewer assertions: ${counts}`, name);
  }
}

function reportAlone(guard: Guard, path: string, markers: Iterable<string>): void {
  for (const marker of markers) {
    report(guard, path, `a new \`${marker}\`, which keeps other tests from running`, marker);
  }
}

function guardDeleted(guard: Guard, { path, movedTo, before }: Compared): void {
  // A file Hum can read and finds no test in is a helper: deleting it weakens nothing by itself.
  if (before !== undefined && before.cases.length === 0 && before.shared === 0) return;
  const moves = (before?.cases ?? []).map((left) => ({ left, arrived: guard.arrivals.get(left.name)?.shift() }));
  if (moves.length === 0 || moves.some(({ arrived }) => arrived === undefined)) {
    const moved = `the test file was moved to \`${movedTo}\`, which isn't a test file Hum reads`;
    report(guard, path, movedTo === undefined ? "the test file was deleted" : moved);
    return;
  }
  for (const { left, arrived } of moves) {
    if (arrived) reportWeaker(guard, left.name, { path, skipped: left.skipped, assertions: left.assertions }, arrived);
  }
  const shared = before?.shared ?? 0;
  if (shared <= guard.spare) guard.spare -= shared;
  else report(guard, path, `the file's ${shared} \`${SHARED}\` went with it, and no file gained them`, SHARED);
}

/** What the guard compares of one test, or of several of the same name counted together. */
interface Side {
  skipped: number;
  assertions: number;
  /** The condition one test's skip depends on, as it is written. */
  on?: string;
}

const sideOf = (cases: readonly Case[]): Side => ({
  skipped: cases.filter((found) => found.skipped).length,
  assertions: cases.reduce((total, found) => total + found.assertions, 0),
});
const sideOfOne = (found: Case | undefined): Side => ({
  ...sideOf(found ? [found] : []),
  ...(found?.on === undefined ? {} : { on: found.on }),
});

/**
 * How the tests of one name got weaker, each way once. As many before as after are compared one by
 * one, in the order written: counted together, what one gains would hide what another loses.
 */
function weakened(before: Tests, after: Tests, name: string): Set<string> {
  const was = before.cases.filter((found) => found.name === name);
  const now = after.cases.filter((found) => found.name === name);
  const pairs: Array<[Side, Side]> =
    was.length === now.length
      ? was.map((found, at) => [sideOfOne(found), sideOfOne(now[at])])
      : [[sideOf(was), sideOf(now)]];
  const words = new Set<string>();
  for (const [had, has] of pairs) {
    if (has.skipped > had.skipped) words.add("is now skipped");
    // A test skipped on a condition may have run: skipped on another, it may have stopped.
    else if (has.skipped > 0 && had.on !== undefined && has.on !== had.on) {
      words.add(
        `is skipped another way: \`${had.on}\` before, ${has.on === undefined ? "whatever happens" : `\`${has.on}\``} now`,
      );
    } else if (has.assertions < had.assertions) {
      words.add(`has fewer assertions: ${had.assertions} before, ${has.assertions} now`);
    }
  }
  return words;
}

function guardChanged(guard: Guard, path: string, before: Tests, after: Tests): void {
  for (const name of lost(names(before), names(after))) {
    const arrived = guard.arrivals.get(name)?.shift();
    const left = {
      path,
      skipped: skips(before, name) > skips(after, name),
      assertions: assertions(before, name) - assertions(after, name),
    };
    if (arrived) reportWeaker(guard, name, left, arrived);
    else report(guard, path, `the test "${name}" is gone`, name);
  }
  for (const name of new Set(names(after).filter((kept) => names(before).includes(kept)))) {
    for (const words of weakened(before, after, name)) report(guard, path, `the test "${name}" ${words}`, name);
  }
  for (const skip of lost(after.skips, before.skips)) report(guard, path, `a new skip: \`${skip}\``, skip);
  reportAlone(guard, path, lost(after.exclusive, before.exclusive));
  if (after.shared < before.shared) {
    report(guard, path, `fewer \`${SHARED}\`: ${before.shared} before, ${after.shared} now`, SHARED);
  }
}

/** A new file's skipped suites cost nothing, until a test that ran elsewhere moves under one. */
function guardReceiving(guard: Guard, { path, after }: Compared): void {
  for (const skip of new Set(after?.skips ?? [])) report(guard, path, `a new skip: \`${skip}\``, skip);
}

export function guardTests(comparison: Comparison, isTest: PathMatcher): Finding[] {
  const compared = comparison.changes.flatMap((change) => comparedOf(change, comparison, isTest) ?? []);
  const gained = ({ kind, before, after }: Compared) =>
    kind === "deleted" ? 0 : Math.max(0, (after?.shared ?? 0) - (before?.shared ?? 0));
  const guard: Guard = {
    arrivals: arrivalsOf(compared),
    spare: compared.reduce((total, file) => total + gained(file), 0),
    received: new Set(),
    findings: [],
  };

  for (const file of compared) {
    // A new file has nothing of its own to lose, and its tests only count as where others may have
    // moved to. A test it marks to run alone still costs the tests of the other files.
    if (file.kind === "added") reportAlone(guard, file.path, new Set(file.after?.exclusive ?? []));
    else if (file.kind === "deleted") guardDeleted(guard, file);
    else if (file.before && file.after) guardChanged(guard, file.path, file.before, file.after);
  }
  for (const file of compared.filter(({ kind, path }) => kind === "added" && guard.received.has(path))) {
    guardReceiving(guard, file);
  }
  return guard.findings;
}

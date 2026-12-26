import { describe, expect, it } from "vitest";
import { checkComments } from "../../src/checks/comments.js";
import { describeFinding } from "../../src/checks/findings.js";
import { COMMENT_CHECK, runOwnChecks } from "../../src/checks/own.js";
import { comparisonOf, type Files } from "./compare.js";

const ITEMS = ["SL-1", "SL-2", "SL-12"];
const found = (before: Files, after: Files) => checkComments(comparisonOf(before, after), ITEMS).map(describeFinding);

function unexplained(after: Files, deviations: string, comments = true): string[] | undefined {
  const settings = { tests: [], comments, itemIds: ITEMS };
  const check = runOwnChecks(comparisonOf({}, after), settings, deviations).find((each) => each.name === COMMENT_CHECK);
  return check?.findings.map(describeFinding);
}

const LANGUAGES = [
  {
    language: "TypeScript",
    path: "src/lists/list.ts",
    comment: (text: string) => `// ${text}`,
    code: "export const a = 1;",
  },
  { language: "Python", path: "lists/list.py", comment: (text: string) => `# ${text}`, code: "a = 1" },
  { language: "Go", path: "lists/list.go", comment: (text: string) => `/* ${text} */`, code: "var a = 1" },
];

const KINDS = [
  { kind: "a work item", cites: "SL-2", message: "a comment cites the work item SL-2" },
  { kind: "an acceptance criterion", cites: "AC-3", message: "a comment cites the acceptance criterion AC-3" },
  { kind: "a pull request by its number", cites: "#41", message: "a comment cites #41" },
  {
    kind: "a pull request by its address",
    cites: "https://github.com/example-org/recipe-box/pull/41",
    message: "a comment links to a pull request: https://github.com/example-org/recipe-box/pull/41",
  },
  {
    kind: "a path under hum/specs/",
    cites: "hum/specs/shopping-list/plan.md",
    message: "a comment points into the specs: hum/specs/shopping-list/plan.md",
  },
  {
    kind: "a business rule without its spec's key",
    cites: "BR-2",
    message: "a comment cites BR-2 without its spec's key",
  },
  {
    kind: "a technical decision without its spec's key",
    cites: "TD-7",
    message: "a comment cites TD-7 without its spec's key",
  },
  {
    kind: "an open question without its spec's key",
    cites: "OQ-1",
    message: "a comment cites OQ-1 without its spec's key",
  },
];

describe.each(LANGUAGES)("the comment check, in $language", ({ path, comment, code }) => {
  it.each(KINDS)(
    "fails for an added comment that cites $kind, unless the evidence explains it",
    ({ cites, message }) => {
      const text = `${code}\n${comment(`Quantities are added, see ${cites} for why.`)}\n`;

      expect(found({}, { [path]: text })).toEqual([`${path}:2: ${message}`]);
      expect(unexplained({ [path]: text }, `- \`${path}\` cites ${cites}: the licence header asks for it.`)).toEqual(
        [],
      );
      expect(unexplained({ [path]: text }, `- \`${path}\` keeps a comment the reviewer asked for.`)).toHaveLength(1);
      expect(unexplained({ [path]: text }, `- another/file.ts cites ${cites}.`)).toHaveLength(1);
    },
  );

  it("allows a rule or a decision cited with its spec's key", () => {
    const text = `${code}\n${comment("Quantities with the same unit are added (SL/BR-2, M2/TD-13).")}\n`;

    expect(found({}, { [path]: text })).toEqual([]);
  });

  it("ignores the same text in a string", () => {
    const text = `${code.replace("1", '"See SL-2, AC-3, #41 and BR-2"')}\n`;

    expect(found({}, { [path]: text })).toEqual([]);
  });

  it("ignores a comment the branch didn't add", () => {
    const old = `${comment("Kept from SL-1, see AC-1.")}\n${code}\n`;

    expect(found({ [path]: old }, { [path]: `${old}${code.replace("a", "b")}\n` })).toEqual([]);
    expect(found({ [path]: old }, { [path]: `${old}${comment("And AC-2.")}\n` })).toEqual([
      `${path}:3: a comment cites the acceptance criterion AC-2`,
    ]);
  });
});

describe("the comment check", () => {
  it("ignores a file of a kind it doesn't know", () => {
    expect(found({}, { "docs/notes.md": "<!-- SL-2 -->\n# See AC-3 and #41\n", LICENSE: "// SL-2\n" })).toEqual([]);
  });

  it("is off when the project turns it off", () => {
    expect(unexplained({ "src/a.ts": "// SL-2\n" }, "", false)).toBeUndefined();
    expect(unexplained({ "src/a.ts": "// SL-2\n" }, "")).toHaveLength(1);
  });

  it("reports every citation of a line, each once, and a link without the number it ends with", () => {
    const text = "// SL-2 (AC-1, AC-2), from https://git.example/recipes/-/merge_requests/7\n";

    expect(found({}, { "src/a.ts": text })).toEqual([
      "src/a.ts:1: a comment cites the work item SL-2",
      "src/a.ts:1: a comment cites the acceptance criterion AC-1",
      "src/a.ts:1: a comment cites the acceptance criterion AC-2",
      "src/a.ts:1: a comment links to a pull request: https://git.example/recipes/-/merge_requests/7",
    ]);
  });

  it("takes an ID for a work item only when it is one of the project's", () => {
    const text =
      "// Encoded as UTF-8, hashed with SHA-256, dated per ISO-8601.\n// Not SL-3, SL-120 or XSL-1, nor SL-1-beta.\n";

    expect(found({}, { "src/a.ts": text })).toEqual([]);
    expect(found({}, { "src/a.ts": "// SL-12 and SL-1.\n" })).toEqual([
      "src/a.ts:1: a comment cites the work item SL-12",
      "src/a.ts:1: a comment cites the work item SL-1",
    ]);
  });

  it("doesn't take a colour, an anchor or an issue of another kind of number for a pull request", () => {
    const text = "// The header is #fff on #1a2b3c. See docs/api.md#L12 and item&#35;41.\n";

    expect(found({}, { "src/a.css": `/* ${text} */\n`, "src/a.ts": text })).toEqual([]);
  });

  it("reads comments over several lines, doc comments and docstrings", () => {
    const ts = "/**\n * Adds quantities.\n * Built for AC-2.\n */\nexport const a = 1;\n";
    const py = 'def add(a, b):\n    """Adds quantities.\n\n    Built for AC-2.\n    """\n    return a + b\n';

    expect(found({}, { "src/a.ts": ts })).toEqual(["src/a.ts:3: a comment cites the acceptance criterion AC-2"]);
    expect(found({}, { "lists/a.py": py })).toEqual(["lists/a.py:4: a comment cites the acceptance criterion AC-2"]);
  });

  it("reads the comments of the other kinds of file a project holds", () => {
    const files = {
      "db/migrations/004.sql": "-- For AC-1.\nSELECT 1;\n",
      "deploy/Dockerfile": "# For AC-1.\nFROM scratch\n",
      "ci/build.yml": "steps: [] # For AC-1.\n",
      "web/index.html": "<!-- For AC-1. -->\n<p>AC-1</p>\n",
      "web/site.css": "/* For AC-1. */\na { color: red; }\n",
      "app/list.rb": "# For AC-1.\nputs 'AC-1 #{1}'\n",
      "src/main.rs": "// For AC-1.\nfn main() { let a = 'x'; }\n",
    };

    expect(found({}, files)).toEqual(
      Object.keys(files)
        .sort()
        .map((path) => `${path}:1: a comment cites the acceptance criterion AC-1`),
    );
  });

  it("doesn't take the inside of a regular expression or a template for a comment", () => {
    const text =
      "const a = /https?:\\/\\/[^/]+\\/pull\\/\\d+/;\nconst b = `// AC-1 and #41`;\nconst c = 4 / 2; // halves\n";

    expect(found({}, { "src/a.ts": text })).toEqual([]);
  });
});

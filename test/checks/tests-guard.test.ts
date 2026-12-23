import { describe, expect, it } from "vitest";
import { describeFinding } from "../../src/checks/findings.js";
import { pathMatcher } from "../../src/checks/glob.js";
import { GUARD_ON_TESTS, runOwnChecks } from "../../src/checks/own.js";
import { guardTests } from "../../src/checks/tests-guard.js";
import { DEFAULT_TEST_FILES } from "../../src/formats/config.js";
import { comparisonOf, type Files } from "./compare.js";

const isTest = pathMatcher(DEFAULT_TEST_FILES);
const found = (before: Files, after: Files, moved: Files = {}) =>
  guardTests(comparisonOf(before, after, moved), isTest).map(describeFinding);

/** What the guard leaves standing once the evidence has said `deviations`. */
function unexplained(before: Files, after: Files, deviations: string): string[] {
  const settings = { tests: DEFAULT_TEST_FILES, comments: false, itemIds: [] };
  const [guard] = runOwnChecks(comparisonOf(before, after), settings, deviations);
  expect(guard?.name).toBe(GUARD_ON_TESTS);
  return (guard?.findings ?? []).map(describeFinding);
}

// Tests next to the code, as most JavaScript projects write them.
const BESIDE = "src/lists/list.test.ts";
const beside = `import { describe, expect, it } from "vitest";
import { add } from "./list.js";

describe("a list", () => {
  it("adds quantities with the same unit", () => {
    expect(add("2 g", "3 g")).toBe("5 g");
    expect(add("1 kg", "1 kg")).toBe("2 kg");
  });

  it("keeps different units apart", () => {
    expect(add("2 g", "1 cup")).toBe("2 g + 1 cup");
  });
});
`;

// Tests in a folder of their own, as most Python projects write them.
const APART = "tests/test_list.py";
const apart = `import pytest

from lists import add


def test_adds_quantities_with_the_same_unit():
    assert add("2 g", "3 g") == "5 g"
    assert add("1 kg", "1 kg") == "2 kg"


def test_keeps_different_units_apart():
    assert add("2 g", "1 cup") == "2 g + 1 cup"
`;

describe.each([
  {
    layout: "tests next to the code",
    path: BESIDE,
    text: beside,
    name: "adds quantities with the same unit",
    removed: beside.replace(/ {2}it\("adds[\s\S]*?\n {2}\}\);\n\n/, ""),
    skipped: beside.replace('it("adds', 'it.skip("adds'),
    weaker: beside.replace('    expect(add("1 kg", "1 kg")).toBe("2 kg");\n', ""),
  },
  {
    layout: "tests in a folder of their own",
    path: APART,
    text: apart,
    name: "test_adds_quantities_with_the_same_unit",
    removed: apart.replace(/def test_adds[\s\S]*?\n\n\n/, ""),
    skipped: apart.replace("def test_adds", '@pytest.mark.skip(reason="slow")\ndef test_adds'),
    weaker: apart.replace('    assert add("1 kg", "1 kg") == "2 kg"\n', ""),
  },
])("the guard on tests, with $layout", ({ path, text, name, removed, skipped, weaker }) => {
  const explains = `- \`${path}\`: "${name}" covered a rule the spec dropped.`;

  it("passes a branch that leaves the tests alone, or adds to them", () => {
    expect(found({ [path]: text }, { [path]: text, "src/lists/list.ts": "export const add = 1;\n" })).toEqual([]);
    expect(found({}, { [path]: text })).toEqual([]);
    expect(found({ [path]: weaker }, { [path]: text })).toEqual([]);
  });

  it("fails for a deleted test file, unless the evidence explains it", () => {
    expect(found({ [path]: text }, {})).toEqual([`${path}: the test file was deleted`]);
    expect(unexplained({ [path]: text }, {}, `- ${path} tested the importer, which this item removes.`)).toEqual([]);
    expect(unexplained({ [path]: text }, {}, "- A test file went away.")).toHaveLength(1);
  });

  it("fails for a removed test, unless the evidence explains it", () => {
    expect(found({ [path]: text }, { [path]: removed })).toEqual([`${path}: the test "${name}" is gone`]);
    expect(unexplained({ [path]: text }, { [path]: removed }, explains)).toEqual([]);
  });

  it("fails for a newly skipped test, unless the evidence explains it", () => {
    expect(found({ [path]: text }, { [path]: skipped })).toEqual([`${path}: the test "${name}" is now skipped`]);
    expect(unexplained({ [path]: text }, { [path]: skipped }, explains)).toEqual([]);
    // A test that was skipped already is no news.
    expect(found({ [path]: skipped }, { [path]: skipped.replace("2 kg", "2000 g") })).toEqual([]);
  });

  it("fails for a changed test with fewer assertions, unless the evidence explains it", () => {
    expect(found({ [path]: text }, { [path]: weaker })).toEqual([
      `${path}: the test "${name}" has fewer assertions: 2 before, 1 now`,
    ]);
    expect(unexplained({ [path]: text }, { [path]: weaker }, explains)).toEqual([]);
  });

  it("doesn't take an explanation of another file, or of another test, for this one", () => {
    const elsewhere = `- \`src/other.test.ts\`: "${name}" covered a rule the spec dropped.`;
    const another = `- \`${path}\`: "some other test" covered a rule the spec dropped.`;

    expect(unexplained({ [path]: text }, { [path]: removed }, elsewhere)).toHaveLength(1);
    expect(unexplained({ [path]: text }, { [path]: removed }, another)).toHaveLength(1);
    expect(unexplained({ [path]: text }, { [path]: removed }, "None.")).toHaveLength(1);
  });
});

describe("the guard on tests", () => {
  it("reads only the project's test files", () => {
    const helper = 'export function it(name: string) {}\nit("adds");\n';

    expect(found({ "src/lists/helper.ts": helper }, {})).toEqual([]);
    expect(found({ "checks/list.check.ts": beside }, {})).toEqual([]);
    expect(
      guardTests(comparisonOf({ "checks/list.check.ts": beside }, {}), pathMatcher(["checks/**"])).map(describeFinding),
    ).toEqual(["checks/list.check.ts: the test file was deleted"]);
  });

  it("lets a test move to another file, and a file take another name", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("removes", () => {\n  expect(2).toBe(2);\n});\n';

    expect(found({ "a.test.ts": one + two }, { "a.test.ts": one, "b.test.ts": two })).toEqual([]);
    expect(found({ "a.test.ts": one }, { "b.test.ts": one })).toEqual([]);
    expect(found({ "a.test.ts": one }, { "lists/a.test.ts": one }, { "lists/a.test.ts": "a.test.ts" })).toEqual([]);
    expect(found({ "a.test.ts": one + two }, { "b.test.ts": one })).toEqual(["a.test.ts: the test file was deleted"]);
  });

  it("lets a helper among the tests go, since it holds none", () => {
    expect(found({ "test/helpers.ts": "export const root = process.cwd();\n" }, {})).toEqual([]);
  });

  it("doesn't count what a comment or a string holds", () => {
    const before = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const commented = '// it("adds", () => {\n//   expect(1).toBe(1);\n// });\n';
    const quoted = 'it("adds", () => {\n  expect(1).toBe(1);\n  const note = "it.skip(";\n  // expect(2)\n});\n';

    expect(found({ "a.test.ts": before }, { "a.test.ts": commented })).toEqual(['a.test.ts: the test "adds" is gone']);
    expect(found({ "a.test.ts": before }, { "a.test.ts": quoted })).toEqual([]);
  });

  it("reports a suite that is newly skipped, and assertions lost outside any test", () => {
    const before =
      'function same(a, b) {\n  expect(a).toEqual(b);\n}\ndescribe("a list", () => {\n  it("adds", () => same(1, 1));\n});\n';
    const skipped = before.replace('describe("a list"', 'describe.skip("a list"');
    const hollow = before.replace("  expect(a).toEqual(b);\n", "");

    expect(found({ "a.test.ts": before }, { "a.test.ts": skipped })).toEqual([
      "a.test.ts: a new skip: `describe.skip(`",
    ]);
    expect(found({ "a.test.ts": before }, { "a.test.ts": hollow })).toEqual([
      "a.test.ts: fewer assertions outside its tests: 1 before, 0 now",
    ]);
  });

  it.each([
    [
      "Go",
      "lists/list_test.go",
      'package lists\n\nfunc TestAdd(t *testing.T) {\n\tif add(1, 2) != 3 {\n\t\tt.Errorf("got %d", add(1, 2))\n\t}\n}\n',
      (text: string) => text.replace("\tif add", '\tt.Skip("flaky")\n\tif add'),
      ["lists/list_test.go: a new skip: `t.Skip(`"],
    ],
    [
      "Ruby",
      "spec/list_spec.rb",
      'describe List do\n  it "adds" do\n    expect(add(1, 2)).to eq(3)\n  end\nend\n',
      (text: string) => text.replace('  it "adds"', '  xit "adds"'),
      ['spec/list_spec.rb: the test "adds" is now skipped'],
    ],
    [
      "Java",
      "src/test/java/lists/ListTest.java",
      "class ListTest {\n  @Test\n  void adds() {\n    assertEquals(3, add(1, 2));\n  }\n}\n",
      (text: string) => text.replace("  @Test\n", '  @Disabled("later")\n  @Test\n'),
      ['src/test/java/lists/ListTest.java: the test "adds" is now skipped'],
    ],
    [
      "Rust",
      "tests/list.rs",
      "#[test]\nfn adds() {\n    assert_eq!(add(1, 2), 3);\n}\n",
      (text: string) => text.replace("#[test]\n", "#[test]\n#[ignore]\n"),
      ['tests/list.rs: the test "adds" is now skipped'],
    ],
  ])("reads the tests of %s", (_language, path, text, weaken, expected) => {
    expect(found({ [path]: text }, { [path]: text })).toEqual([]);
    expect(found({ [path]: text }, { [path]: weaken(text) })).toEqual(expected);
    expect(found({ [path]: text }, {})).toEqual([`${path}: the test file was deleted`]);
  });

  it("says nothing of a changed test file in a language it can't read, and still reports one deleted", () => {
    const path = "tests/list_test.exs";

    expect(found({ [path]: 'test "adds" do\nend\n' }, { [path]: "" })).toEqual([]);
    expect(found({ [path]: 'test "adds" do\nend\n' }, {})).toEqual([`${path}: the test file was deleted`]);
  });
});

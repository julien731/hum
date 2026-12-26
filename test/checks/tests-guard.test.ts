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

const alone = (path: string, marker: string) => `${path}: a new \`${marker}\`, which keeps other tests from running`;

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

  it("holds a moved test to what it was: skipped or emptied where it arrives, it is reported there", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("removes", () => {\n  expect(2).toBe(2);\n});\n';
    const skipped = one.replace("it(", "it.skip(");
    const emptied = 'it("adds", () => {});\n';

    expect(found({ "a.test.ts": one }, { "b.test.ts": skipped })).toEqual([
      'b.test.ts: the test "adds", moved from `a.test.ts`, is now skipped',
    ]);
    expect(found({ "a.test.ts": one }, { "b.test.ts": emptied })).toEqual([
      'b.test.ts: the test "adds", moved from `a.test.ts`, has fewer assertions: 1 before, 0 now',
    ]);
    expect(found({ "a.test.ts": one + two }, { "a.test.ts": two, "b.test.ts": skipped })).toEqual([
      'b.test.ts: the test "adds", moved from `a.test.ts`, is now skipped',
    ]);
    expect(
      found({ "a.test.ts": one + two, "b.test.ts": two }, { "a.test.ts": two, "b.test.ts": two + emptied }),
    ).toEqual(['b.test.ts: the test "adds", moved from `a.test.ts`, has fewer assertions: 1 before, 0 now']);
    // Skipped before the move, or gaining assertions with it, is no loss.
    expect(found({ "a.test.ts": skipped }, { "b.test.ts": skipped })).toEqual([]);
    expect(found({ "a.test.ts": emptied }, { "b.test.ts": one })).toEqual([]);
  });

  it("reports the skipped suite of a new file once a test that ran elsewhere moves under it", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const under = `describe.skip("a list", () => {\n${one}});\n`;

    expect(found({ "a.test.ts": one }, { "b.test.ts": under })).toEqual(["b.test.ts: a new skip: `describe.skip`"]);
    expect(found({}, { "b.test.ts": under })).toEqual([]);
  });

  it("takes an explanation of a weakened move that names the file the test arrived in", () => {
    const before = { "a.test.ts": 'it("adds", () => {\n  expect(1).toBe(1);\n});\n' };
    const after = { "b.test.ts": 'it.skip("adds", () => {\n  expect(1).toBe(1);\n});\n' };

    expect(unexplained(before, after, '- `b.test.ts`: "adds" waits on the new importer.')).toEqual([]);
    expect(unexplained(before, after, '- `a.test.ts`: "adds" waits on the new importer.')).toHaveLength(1);
  });

  it("takes a test file moved to where it is no test, or to a name it can't read, for a deleted one", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const moved = (to: string, files: Files = {}) =>
      found({ "src/list.test.ts": one }, { [to]: one, ...files }, { [to]: "src/list.test.ts" });

    expect(moved("src/list.ts")).toEqual([
      "src/list.test.ts: the test file was moved to `src/list.ts`, which isn't a test file Hum reads",
    ]);
    expect(moved("src/list.test.ts.disabled")).toEqual([
      "src/list.test.ts: the test file was moved to `src/list.test.ts.disabled`, which isn't a test file Hum reads",
    ]);
    // Its tests may have gone to a file that is still one.
    expect(moved("src/list.ts", { "src/all.test.ts": one })).toEqual([]);
    expect(moved("src/lists/list.test.ts")).toEqual([]);
  });

  it("reports a test that now runs alone, and one that runs on a condition", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("removes", () => {\n  expect(2).toBe(2);\n});\n';
    const changed = (after: string) => found({ "a.test.ts": one + two }, { "a.test.ts": after });

    expect(changed(one.replace("it(", "it.only(") + two)).toEqual([alone("a.test.ts", "it.only")]);
    expect(changed(`describe.only("a list", () => {\n${one}});\n${two}`)).toEqual([
      alone("a.test.ts", "describe.only"),
    ]);
    expect(changed(one.replace("it(", "fit(") + two)).toEqual([alone("a.test.ts", "fit")]);
    expect(changed(`${one}it.only.each([1, 2])("removes", (n) => {\n  expect(n).toBe(n);\n});\n`)).toEqual([
      alone("a.test.ts", "it.only.each"),
    ]);
    expect(changed(one.replace("it(", "it.skipIf(true)(") + two)).toEqual([
      'a.test.ts: the test "adds" is now skipped',
    ]);
    expect(changed(one + two.replace("it(", "it.runIf(false)("))).toEqual([
      'a.test.ts: the test "removes" is now skipped',
    ]);
  });

  it("reports a test that runs alone in a new file, since it stops the tests of the others", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("removes", () => {\n  expect(2).toBe(2);\n});\n';
    const added = (text: string) => found({ "a.test.ts": one }, { "a.test.ts": one, "b.test.ts": text });

    expect(added(two)).toEqual([]);
    expect(added(two.replace("it(", "it.only("))).toEqual([alone("b.test.ts", "it.only")]);
    expect(added(`describe.only("a list", () => {\n${two}});\n`)).toEqual([alone("b.test.ts", "describe.only")]);
    expect(added(`fdescribe("a list", () => {\n${two}});\n`)).toEqual([alone("b.test.ts", "fdescribe")]);
    // Once per file and marker, and with what a test moved under a skipped suite reports.
    expect(added(two.replace("it(", "it.only(") + one.replace("it(", "it.only("))).toEqual([
      alone("b.test.ts", "it.only"),
    ]);
    expect(
      found(
        { "a.test.ts": one },
        { "b.test.ts": `describe.skip("a list", () => {\n${one}});\nit.only("x", () => {});\n` },
      ),
    ).toEqual([alone("b.test.ts", "it.only"), "b.test.ts: a new skip: `describe.skip`"]);
  });

  it("reads a focused example or group in Ruby as one that runs alone", () => {
    const spec = 'describe List do\n  it "adds" do\n    expect(add(1, 2)).to eq(3)\n  end\nend\n';
    const path = "spec/list_spec.rb";

    expect(found({ [path]: spec }, { [path]: spec.replace('  it "adds"', '  fit "adds"') })).toEqual([
      alone(path, "fit"),
    ]);
    expect(
      found({ [path]: spec }, { [path]: spec, "spec/new_spec.rb": spec.replace("describe", "fdescribe") }),
    ).toEqual([alone("spec/new_spec.rb", "fdescribe")]);
    // A method that happens to be called `fit` is no example.
    expect(found({ [path]: spec }, { [path]: spec.replace("    expect", "    fit model\n    expect") })).toEqual([]);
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

  it("takes no text in a string for an assertion, a skip or a test", () => {
    const before = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const changed = (after: string, from = before) => found({ "a.test.ts": from }, { "a.test.ts": after });
    const sampled = before.replace("expect(1).toBe(1);", 'expect(1).toBe(1);\n  const sample = "expect(2)";');

    expect(changed(before.replace("expect(1).toBe(1);", 'const sample = "expect(";'))).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    expect(changed(before.replace("expect(1).toBe(1);", "const sample = `\n  expect(1).toBe(1);\n`;"))).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    expect(changed(before.replace("expect(1).toBe(1);", "const sample = /expect(1)/;"))).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    // A sample that goes takes no assertion with it, and a name may look like one.
    expect(changed(before, sampled)).toEqual([]);
    expect(changed('it("expect(x) holds", () => {});\n', 'it("expect(x) holds", () => {});\n')).toEqual([]);
    expect(changed(sampled.replace('"expect(2)"', '"describe.skip(" + "it.only("'))).toEqual([]);
    expect(changed(`const sample = 'it("adds", () => { expect(1).toBe(1); })';\n`)).toEqual([
      'a.test.ts: the test "adds" is gone',
    ]);
  });

  it("takes no text in a Python string for an assertion", () => {
    const hollow = apart.replace(
      '    assert add("2 g", "1 cup") == "2 g + 1 cup"\n',
      '    sample = """\n    assert True\n    """\n',
    );

    expect(found({ [APART]: apart }, { [APART]: hollow })).toEqual([
      `${APART}: the test "test_keeps_different_units_apart" has fewer assertions: 1 before, 0 now`,
    ]);
  });

  it("reports a suite that is newly skipped, and assertions lost outside any test", () => {
    const before =
      'function same(a, b) {\n  expect(a).toEqual(b);\n}\ndescribe("a list", () => {\n  it("adds", () => same(1, 1));\n});\n';
    const skipped = before.replace('describe("a list"', 'describe.skip("a list"');
    const hollow = before.replace("  expect(a).toEqual(b);\n", "");

    expect(found({ "a.test.ts": before }, { "a.test.ts": skipped })).toEqual([
      "a.test.ts: a new skip: `describe.skip`",
    ]);
    expect(found({ "a.test.ts": before }, { "a.test.ts": hollow })).toEqual([
      "a.test.ts: fewer `assertions outside its tests`: 1 before, 0 now",
    ]);
  });

  it("reports a test moved under a suite that was skipped already", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("removes", () => {\n  expect(2).toBe(2);\n});\n';
    const skipped = (text: string, call = "describe.skip") => `${call}("old ones", () => {\n${text}});\n`;
    const changed = (before: string, after: string) => found({ "a.test.ts": before }, { "a.test.ts": after });

    expect(changed(one + skipped(two), skipped(one + two))).toEqual(['a.test.ts: the test "adds" is now skipped']);
    expect(changed(one + skipped(two, "xdescribe"), skipped(one + two, "xdescribe"))).toEqual([
      'a.test.ts: the test "adds" is now skipped',
    ]);
    expect(changed(one + skipped(two), skipped(`describe("inner", () => {\n${one}});\n${two}`))).toEqual([
      'a.test.ts: the test "adds" is now skipped',
    ]);
    // From another file, it is reported where it arrives.
    expect(found({ "a.test.ts": one, "b.test.ts": skipped(two) }, { "b.test.ts": skipped(one + two) })).toEqual([
      'b.test.ts: the test "adds", moved from `a.test.ts`, is now skipped',
    ]);
    // A suite the file gains is reported once, for the suite. One that stays skipped is no news, and
    // a test that leaves it runs again.
    expect(changed(one + two, one + skipped(two))).toEqual(["a.test.ts: a new skip: `describe.skip`"]);
    expect(changed(one + skipped(two), `${one.replace("toBe(1)", "toBe(1.0)")}${skipped(two)}`)).toEqual([]);
    expect(changed(skipped(one + two), one + skipped(two))).toEqual([]);
    // What follows the suite isn't in it.
    expect(changed(skipped(two) + one, skipped(two) + one.replace("toBe(1)", "toBe(1.0)"))).toEqual([]);
    expect(changed(one + skipped(two), skipped(two) + one)).toEqual([]);
  });

  it("reports an example moved under a group that was skipped already, in Ruby", () => {
    const path = "spec/list_spec.rb";
    const example = (name: string, indent = "  ") =>
      `${indent}it "${name}" do\n${indent}  expect(1).to eq(1)\n${indent}end\n`;
    const before = `describe List do\n${example("adds")}  xcontext "old ones" do\n${example("removes", "    ")}  end\nend\n`;
    const after = `describe List do\n  xcontext "old ones" do\n${example("adds", "    ")}${example("removes", "    ")}  end\nend\n`;
    const below = `describe List do\n  xcontext "old ones" do\n${example("removes", "    ")}  end\n${example("adds")}end\n`;

    expect(found({ [path]: before }, { [path]: after })).toEqual([`${path}: the test "adds" is now skipped`]);
    expect(found({ [path]: before }, { [path]: below })).toEqual([]);
  });

  it("reports the assertions outside any test that a deleted file held, unless a file gained them", () => {
    const hook = "beforeEach(() => {\n  expect(ready()).toBe(true);\n});\n";
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const lostThem = "a.test.ts: the file's 1 `assertions outside its tests` went with it, and no file gained them";

    expect(found({ "a.test.ts": hook + one }, { "b.test.ts": one })).toEqual([lostThem]);
    expect(found({ "a.test.ts": hook + one }, { "b.test.ts": hook + one })).toEqual([]);
    expect(found({ "a.test.ts": hook + one, "b.test.ts": "" }, { "b.test.ts": hook + one })).toEqual([]);
    // What one file gained pays for one file's loss only.
    expect(
      found(
        { "a.test.ts": hook + one, "c.test.ts": hook + one.replace("adds", "removes") },
        { "b.test.ts": hook + one + one.replace("adds", "removes") },
      ),
    ).toEqual([lostThem.replace("a.test.ts", "c.test.ts")]);
    expect(
      unexplained(
        { "a.test.ts": hook + one },
        { "b.test.ts": one },
        "- `a.test.ts`: its `assertions outside its tests` checked a setup the server does now.",
      ),
    ).toEqual([]);
    expect(
      unexplained({ "a.test.ts": hook + one }, { "b.test.ts": one }, "- `a.test.ts` moved to `b.test.ts`."),
    ).toHaveLength(1);
  });

  it("compares tests of the same name one by one, so that one doesn't pay for another", () => {
    const adds = (suite: string, body: string, call = "it") =>
      `describe("${suite}", () => {\n  ${call}("adds", () => {\n${body}  });\n});\n`;
    const one = "    expect(1).toBe(1);\n";
    const before = adds("lists", one) + adds("recipes", one);
    const changed = (after: string, from = before) => found({ "a.test.ts": from }, { "a.test.ts": after });

    expect(changed(adds("lists", "") + adds("recipes", one + one))).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    expect(
      changed(
        adds("lists", one, "it.skip") + adds("recipes", one),
        adds("lists", one) + adds("recipes", one, "it.skip"),
      ),
    ).toEqual(['a.test.ts: the test "adds" is now skipped']);
    // Each way a name got weaker is said once.
    expect(changed(adds("lists", "") + adds("recipes", ""))).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    expect(changed(adds("lists", one + one) + adds("recipes", one))).toEqual([]);
  });

  it("reports a test skipped on a condition when the condition changes", () => {
    const one = (call: string) => `${call}("adds", () => {\n  expect(1).toBe(1);\n});\n`;
    const changed = (before: string, after: string) => found({ "a.test.ts": before }, { "a.test.ts": after });

    expect(changed(one("it.skipIf(false)"), one("it.skipIf(true)"))).toEqual([
      'a.test.ts: the test "adds" is skipped another way: `it.skipIf(false)` before, `it.skipIf(true)` now',
    ]);
    expect(changed(one("it.runIf(isLinux)"), one("it.skip"))).toEqual([
      'a.test.ts: the test "adds" is skipped another way: `it.runIf(isLinux)` before, whatever happens now',
    ]);
    // The same condition is no news, and neither is a skip that gains one or goes.
    expect(changed(one("it.skipIf(isCI)"), one("it.skipIf(isCI)").replace("toBe(1)", "toBe(1.0)"))).toEqual([]);
    expect(changed(one("it.skip"), one("it.skipIf(isCI)"))).toEqual([]);
    expect(changed(one("it.skipIf(isCI)"), one("it"))).toEqual([]);

    const python = (condition: string) =>
      apart.replace("def test_adds", `@pytest.mark.skipif(${condition}, reason="slow")\ndef test_adds`);
    expect(found({ [APART]: python('sys.platform == "win32"') }, { [APART]: python("True") })).toEqual([
      `${APART}: the test "test_adds_quantities_with_the_same_unit" is skipped another way: \`@pytest.mark.skipif(sys.platform == "win32", reason="slow")\` before, \`@pytest.mark.skipif(True, reason="slow")\` now`,
    ]);
    const wrapped = (condition: string) =>
      apart.replace("def test_adds", `@pytest.mark.skipif(\n    ${condition},\n    reason="slow",\n)\ndef test_adds`);
    expect(found({ [APART]: wrapped("False") }, { [APART]: wrapped("True") })).toHaveLength(1);
    expect(
      found({ [APART]: python('os.environ.get("CI") == "0"') }, { [APART]: python('os.environ.get("CI") == "1"') }),
    ).toHaveLength(1);
    expect(found({ [APART]: python("True") }, { [APART]: python("True").replace("2 kg", "2000 g") })).toEqual([]);
  });

  it("reads the body of a Python test whose signature or whose text closes at the test's own indent", () => {
    const test = (signature: string, body: string) => `def test_adds${signature}:\n${body}`;
    const two = "    assert add(1, 2) == 3\n    assert add(2, 2) == 4\n";
    const wrapped = "(\n    client, database_session\n)";
    const text = '    sample = """\nfirst\n"""\n';
    const path = "tests/test_add.py";
    const changed = (before: string, after: string) => found({ [path]: before }, { [path]: after });

    expect(changed(test("(client)", two), test(wrapped, two))).toEqual([]);
    expect(changed(test(wrapped, two), test(wrapped, two.replace("    assert add(2, 2) == 4\n", "")))).toEqual([
      `${path}: the test "test_adds" has fewer assertions: 2 before, 1 now`,
    ]);
    expect(changed(test("()", two), test("()", text + two))).toEqual([]);
    expect(changed(test("()", text + two), test("()", `${text}    assert add(1, 2) == 3\n`))).toEqual([
      `${path}: the test "test_adds" has fewer assertions: 2 before, 1 now`,
    ]);
  });

  it("counts an assertion for the test whose body holds it, and for no test after that body ends", () => {
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const hollow = 'it("adds", () => {});\nfunction unused() {\n  expect(1).toBe(1);\n}\n';
    const hook = "afterEach(() => {\n  expect(clean()).toBe(true);\n});\n";

    expect(found({ "a.test.ts": one }, { "a.test.ts": hollow })).toEqual([
      'a.test.ts: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    expect(found({ "a.test.ts": one + hook }, { "a.test.ts": one })).toEqual([
      "a.test.ts: fewer `assertions outside its tests`: 1 before, 0 now",
    ]);
    expect(
      found(
        { [APART]: apart },
        {
          [APART]: `${apart.replace('    assert add("2 g", "1 cup") == "2 g + 1 cup"\n', "    pass\n")}\n\ndef check():\n    assert add("2 g", "1 cup") == "2 g + 1 cup"\n`,
        },
      ),
    ).toEqual([`${APART}: the test "test_keeps_different_units_apart" has fewer assertions: 1 before, 0 now`]);
    const go =
      'package lists\n\nfunc TestAdd(t *testing.T) {\n\tif add(1, 2) != 3 {\n\t\tt.Errorf("got %d", add(1, 2))\n\t}\n}\n';
    const goHollow =
      'package lists\n\nfunc TestAdd(t *testing.T) {\n}\n\nfunc check(t *testing.T) {\n\tt.Errorf("got %d", add(1, 2))\n}\n';
    expect(found({ "lists/list_test.go": go }, { "lists/list_test.go": goHollow })).toEqual([
      'lists/list_test.go: the test "TestAdd" has fewer assertions: 1 before, 0 now',
    ]);
    const ruby = 'describe List do\n  it "adds" do\n    expect(add(1, 2)).to eq(3)\n  end\nend\n';
    const rubyHollow =
      'describe List do\n  it "adds" do\n  end\n\n  def check\n    expect(add(1, 2)).to eq(3)\n  end\nend\n';
    expect(found({ "spec/list_spec.rb": ruby }, { "spec/list_spec.rb": rubyHollow })).toEqual([
      'spec/list_spec.rb: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    const java = "class ListTest {\n  @Test\n  void adds() {\n    assertEquals(3, add(1, 2));\n  }\n}\n";
    const javaHollow =
      "class ListTest {\n  @Test\n  void adds() {\n  }\n\n  void check() {\n    assertEquals(3, add(1, 2));\n  }\n}\n";
    expect(found({ "src/test/java/ListTest.java": java }, { "src/test/java/ListTest.java": javaHollow })).toEqual([
      'src/test/java/ListTest.java: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
    const rust = "#[test]\nfn adds() {\n    assert_eq!(add(1, 2), 3);\n}\n";
    const rustHollow = "#[test]\nfn adds() {\n}\n\nfn check() {\n    assert_eq!(add(1, 2), 3);\n}\n";
    expect(found({ "tests/list.rs": rust }, { "tests/list.rs": rustHollow })).toEqual([
      'tests/list.rs: the test "adds" has fewer assertions: 1 before, 0 now',
    ]);
  });

  it("reports a test that skips itself from its body, in the ways the runners give", () => {
    const before = 'test("adds", async ({ page }) => {\n  expect(1).toBe(1);\n});\n';
    const inside = (line: string) =>
      found({ "a.spec.ts": before }, { "a.spec.ts": before.replace("  expect", `  ${line}\n  expect`) });

    expect(inside('test.skip(true, "flaky");')).toEqual(["a.spec.ts: a new skip: `test.skip`"]);
    expect(inside("test.skip();")).toEqual(["a.spec.ts: a new skip: `test.skip`"]);
    expect(inside("test.fixme();")).toEqual(["a.spec.ts: a new skip: `test.fixme`"]);
    expect(inside("ctx.skip();")).toEqual(["a.spec.ts: a new skip: `ctx.skip`"]);
    expect(
      found({ "a.spec.ts": before }, { "a.spec.ts": `test.describe.fixme("a list", () => {\n${before}});\n` }),
    ).toEqual(["a.spec.ts: a new skip: `test.describe.fixme`"]);
    const suite = (call: string) =>
      found(
        { "a.spec.ts": `describe("a list", () => {\n${before}});\n` },
        { "a.spec.ts": `${call}("a list", () => {\n${before}});\n` },
      );
    expect(suite("describe.skipIf(true)")).toEqual(["a.spec.ts: a new skip: `describe.skipIf(true)`"]);
    expect(suite("describe.runIf(false)")).toEqual(["a.spec.ts: a new skip: `describe.runIf(false)`"]);
    expect(suite("describe.skip.each([1, 2])")).toEqual(["a.spec.ts: a new skip: `describe.skip.each([1, 2])`"]);
    expect(suite("describe.each([1, 2])")).toEqual([]);
    // A test skipped where it is declared is reported once, by its name.
    expect(found({ "a.spec.ts": before }, { "a.spec.ts": before.replace("test(", "test.skip(") })).toEqual([
      'a.spec.ts: the test "adds" is now skipped',
    ]);
  });

  it("takes an entry of the evidence for what it names, and for nothing else in the file", () => {
    const path = "src/list.test.ts";
    const one = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
    const two = 'it("adds two", () => {\n  expect(2).toBe(2);\n});\n';
    const three = 'it("sorts by aisle", () => {\n  expect(3).toBe(3);\n});\n';
    const suite = (text: string, call = "describe") => `${call}("a list", () => {\n${text}});\n`;
    const left = (after: string, deviations: string) =>
      unexplained({ [path]: suite(one + two + three) }, { [path]: after }, deviations);
    const gone = `- \`${path}\`: the test "sorts by aisle" is gone, with the sorting it covered.`;
    const skips = `${path}: a new skip: \`describe.skip\``;

    // One entry for a removed test says nothing of the suite skipped around the others, or of `.only`.
    const worse = suite(one.replace("it(", "it.only(") + two, "describe.skip");
    expect(left(worse, gone)).toEqual([skips, alone(path, "it.only")]);
    expect(left(worse, `${gone}\n- \`${path}\`: \`describe.skip\` until the importer lands.`)).toEqual([
      alone(path, "it.only"),
    ]);
    expect(
      left(worse, `${gone}\n- \`${path}\`: \`describe.skip\` and \`it.only\` while the importer is rebuilt.`),
    ).toEqual([]);
    // Nor does an entry written for the comment check.
    expect(
      left(suite(one + two + three, "describe.skip"), `- \`${path}\` cites AC-2: the header is generated.`),
    ).toEqual([skips]);

    // A name that starts another's is not that other test.
    expect(left(suite(two + three), `- \`${path}\`: the test "adds two" is gone.`)).toEqual([
      `${path}: the test "adds" is gone`,
    ]);
    expect(left(suite(two + three), `- \`${path}\`: the test adds is gone.`)).toHaveLength(1);
    expect(left(suite(two + three), `- \`${path}\`: the test \`adds\` is gone.`)).toEqual([]);
    expect(left(suite(two + three), `- \`${path}\`: 'adds' is gone.`)).toEqual([]);

    // A longer path is another file, and an entry may be wrapped.
    expect(left(suite(one + two), gone.replace(path, `packages/web/${path}`))).toHaveLength(1);
    expect(left(suite(one + two), gone.replace(path, `${path}x`))).toHaveLength(1);
    expect(left(suite(one + two), `- In ${path}. The test "sorts by\n  aisle" is gone.`)).toEqual([]);
  });

  it("takes an entry that names the file and repeats the words for assertions lost outside any test", () => {
    const before = 'function same(a, b) {\n  expect(a).toEqual(b);\n}\nit("adds", () => same(1, 1));\n';
    const after = { "a.test.ts": before.replace("  expect(a).toEqual(b);\n", "") };

    expect(
      unexplained({ "a.test.ts": before }, after, '- `a.test.ts`: "adds" is checked by the server now.'),
    ).toHaveLength(1);
    expect(
      unexplained(
        { "a.test.ts": before },
        after,
        "- `a.test.ts` has fewer `assertions outside its tests`: the helper moved.",
      ),
    ).toEqual([]);
  });

  it.each([
    [
      "Go",
      "lists/list_test.go",
      'package lists\n\nfunc TestAdd(t *testing.T) {\n\tif add(1, 2) != 3 {\n\t\tt.Errorf("got %d", add(1, 2))\n\t}\n}\n',
      (text: string) => text.replace("\tif add", '\tt.Skip("flaky")\n\tif add'),
      ["lists/list_test.go: a new skip: `t.Skip`"],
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

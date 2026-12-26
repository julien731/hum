import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { parseSpec } from "../../src/formats/spec.js";
import { parseLocatedYaml } from "../../src/formats/yaml.js";

const unresolved = (line: number, value: string) => ({
  file: "f",
  line,
  message: `Invalid YAML: \`${value}\` refers to a value that isn't defined: put quotes around text that starts with \`*\``,
});

describe("an alias that names nothing", () => {
  it.each(["*.ts", "**/*.ts", "**bold**"])("is reported on its line for %s", (value) => {
    const { data, errors } = parseLocatedYaml(`a: 1\nb:\n  - ${value}\n`, "f", 10);
    expect(data).toBeUndefined();
    expect(errors).toEqual([unresolved(12, value)]);
  });

  it("is reported each time, as a key or before the anchor it names too", () => {
    const { errors } = parseLocatedYaml("*x : 1\nb: *y\nc: &y 2\n", "f", 1);
    expect(errors).toEqual([unresolved(1, "*x"), unresolved(2, "*y")]);
  });

  it("isn't reported when the text is quoted or the anchor comes first", () => {
    const { data, errors } = parseLocatedYaml('a: &x [1]\nb: *x\nc: "*.ts"\n', "f", 1);
    expect(errors).toEqual([]);
    expect(data).toEqual({ a: [1], b: [1], c: "*.ts" });
  });

  it("doesn't hide the other problems of a plan", () => {
    const text = [
      "---",
      "status: draft",
      "shared_files:",
      "  - path: *.ts",
      "---",
      "## X-1: A",
      "```yaml",
      "id: X-1",
      "type: build",
      "footprint:",
      "  paths: [*.md]",
      "```",
      "## X-2: B",
    ].join("\n");
    expect(parsePlan(text, "f", "x")).toEqual({
      value: undefined,
      diagnostics: [
        unresolved(4, "*.ts"),
        unresolved(11, "*.md"),
        { file: "f", line: 13, message: expect.stringMatching(/^X-2 has no `yaml` block/) },
      ],
    });
  });

  it("is reported in a spec and in the config", () => {
    const spec = "---\nkey: X\ntitle: *T\nstatus: draft\n---\n- **AC-1.** A.\n";
    expect(parseSpec(spec, "f", "x").diagnostics).toEqual([unresolved(3, "*T")]);
    expect(parseConfig("# Settings\ntrusted_people: [*sam]\n", "f").diagnostics).toEqual([unresolved(2, "*sam")]);
  });
});

describe("the line of a problem", () => {
  const text = [
    "status:", //                 10
    "  draft", //                 11
    "shared_files:", //           12
    "  - path: a.ts", //          13
    "    rule: add-only", //      14
    "  -", //                     15
    "    path: b.ts", //          16
    "1: number", //               17
  ].join("\n");

  it.each<[string, (string | number)[], number]>([
    ["a key's own line, not its value's", ["status"], 10],
    ["a key inside a list", ["shared_files", 0, "rule"], 14],
    ["an entry of a list, where its content starts", ["shared_files", 1], 16],
    ["the entry, for a key it doesn't have", ["shared_files", 1, "rule"], 16],
    ["the list's key, for an entry it doesn't have", ["shared_files", 5], 12],
    ["the last key that exists, for a path that goes on past it", ["status", "x", "y"], 10],
    ["the first line of the text, for a key at the top that doesn't exist", ["nope"], 10],
    ["the value's line, for a key given as a number", [1], 17],
    ["the first line of the text, for the whole document", [], 10],
  ])("is %s", (_, path, line) => {
    expect(parseLocatedYaml(text, "f", 10).lineOf(path)).toBe(line);
  });

  it("is where the content starts, or the first line when there is none", () => {
    expect(parseLocatedYaml("\n\na: 1\n", "f", 5).lineOf(["b"])).toBe(7);
    expect(parseLocatedYaml("", "f", 5).lineOf(["b"])).toBe(5);
  });
});

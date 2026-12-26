import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SENSITIVE_PATHS, DEFAULT_TEST_FILES, parseConfig } from "../../src/formats/config.js";
import { repoRoot } from "../helpers.js";

const parse = (text: string) => parseConfig(text, "config.yaml");

describe("hum/config.yaml", () => {
  it("is optional in every section", () => {
    expect(parse("")).toEqual({
      value: {
        file: "config.yaml",
        controlRoom: undefined,
        trustedPeople: [],
        roles: {},
        aiDisclosure: true,
        limits: { localFixRounds: 2, ciFixRounds: 2, reviewCycles: 3, hours: 6, spendUsd: undefined },
        checks: { commands: [], tests: DEFAULT_TEST_FILES, comments: true },
        structure: [],
        sensitivePaths: DEFAULT_SENSITIVE_PATHS,
      },
      diagnostics: [],
    });
  });

  it("takes the control room's settings from its adapter", () => {
    const { value } = parse("control_room:\n  adapter: github\n  repository: example-org/recipe-box\n");
    expect(value?.controlRoom).toEqual({ adapter: "github", repository: "example-org/recipe-box" });
  });

  it.each([
    [
      "an unknown adapter",
      "control_room:\n  adapter: jira\n",
      2,
      "Config `control_room.adapter`: expected adapter: github",
    ],
    ["no adapter", "control_room:\n  repository: a/b\n", 1, "Config `control_room.adapter`: expected adapter: github"],
    [
      "a setting another adapter would have",
      "control_room:\n  adapter: github\n  repository: a/b\n  team: RECIPES\n",
      4,
      "Config has an unknown key `control_room.team`",
    ],
    [
      "a bad repository",
      "control_room:\n  adapter: github\n  repository: recipe-box\n",
      3,
      "Config `control_room.repository`: expected owner/name",
    ],
  ])("refuses %s", (_, text, line, message) => {
    expect(parse(text).diagnostics).toEqual([{ file: "config.yaml", line, message }]);
  });

  it("lets a project leave the AI disclosure out of pull requests", () => {
    expect(parse("evidence:\n  ai_disclosure: false\n").value?.aiDisclosure).toBe(false);
    expect(parse("evidence: {}\n").value?.aiDisclosure).toBe(true);
  });

  it("takes the project's checks in the order they are written", () => {
    const { value, diagnostics } = parse(
      'checks:\n  commands:\n    - name: Tests\n      run: npm test\n    - name: Lint\n      run: "npm run lint -- --quiet"\n',
    );

    expect(diagnostics).toEqual([]);
    expect(value?.checks).toEqual({
      commands: [
        { name: "Tests", run: "npm test" },
        { name: "Lint", run: "npm run lint -- --quiet" },
      ],
      tests: DEFAULT_TEST_FILES,
      comments: true,
    });
  });

  it("lets a project say where its tests are, and turn the comment check off", () => {
    const { value } = parse('checks:\n  tests: ["checks/**"]\n  comments: false\n');

    expect(value?.checks).toEqual({ commands: [], tests: ["checks/**"], comments: false });
  });

  it("gives extra structure to the pairings a project lists, with or without a model", () => {
    const { value, diagnostics } = parse(
      [
        "structure:",
        "  - role: strong-reasoning",
        "    tool: opencode",
        "    model: ollama/qwen3-coder:30b",
        "    files: [plan-template, step-list]",
        "  - role: strong-reasoning",
        "    tool: codex",
        "    files: [reasoning]",
        "",
      ].join("\n"),
    );

    expect(diagnostics).toEqual([]);
    expect(value?.structure).toEqual([
      {
        role: "strong-reasoning",
        tool: "opencode",
        model: "ollama/qwen3-coder:30b",
        files: ["plan-template", "step-list"],
      },
      { role: "strong-reasoning", tool: "codex", model: undefined, files: ["reasoning"] },
    ]);
  });

  it("takes the project's sensitive paths in place of Hum's", () => {
    expect(parse('review:\n  sensitive_paths: ["src/pricing/"]\n').value?.sensitivePaths).toEqual(["src/pricing/"]);
    expect(parse("review: {}\n").value?.sensitivePaths).toEqual(DEFAULT_SENSITIVE_PATHS);
  });

  it.each([
    ["a check without a command", "checks:\n  commands:\n    - name: Tests\n", 3, "Config `checks.commands.0.run`"],
    [
      "two checks with one name",
      "checks:\n  commands:\n    - name: Tests\n      run: a\n    - name: Tests\n      run: b\n",
      2,
      "Config `checks.commands`: two checks have the same name",
    ],
    ["an unknown check setting", "checks:\n  timeout: 5\n", 2, "Config has an unknown key `checks.timeout`"],
    [
      "structure for an unknown tool",
      "structure:\n  - role: strong-reasoning\n    tool: cursor\n    files: [reasoning]\n",
      3,
      "Config `structure.0.tool`: expected one of claude-code, codex, opencode",
    ],
    [
      "structure with an unknown file",
      "structure:\n  - role: strong-reasoning\n    tool: codex\n    files: [checklist]\n",
      4,
      "Config `structure.0.files.0`: expected one of plan-template, step-list, reasoning",
    ],
    [
      "structure with no file",
      "structure:\n  - role: strong-reasoning\n    tool: codex\n    files: []\n",
      4,
      "Config `structure.0.files`: expected at least one file",
    ],
  ])("refuses %s", (_, text, line, message) => {
    const [first] = parse(text).diagnostics;
    expect(first?.line).toBe(line);
    expect(first?.message).toContain(message);
  });

  it("parses Hum's own config", () => {
    const { value, diagnostics } = parseConfig(readFileSync(join(repoRoot, "hum/config.yaml"), "utf8"), "config.yaml");
    expect(diagnostics).toEqual([]);
    expect(value?.controlRoom).toEqual({ adapter: "github", repository: "julien731/hum" });
    expect(value?.aiDisclosure).toBe(false);
  });
});

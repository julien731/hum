import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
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

  it("parses Hum's own config", () => {
    const { value, diagnostics } = parseConfig(readFileSync(join(repoRoot, "hum/config.yaml"), "utf8"), "config.yaml");
    expect(diagnostics).toEqual([]);
    expect(value?.controlRoom).toEqual({ adapter: "github", repository: "julien731/hum" });
    expect(value?.aiDisclosure).toBe(false);
  });
});

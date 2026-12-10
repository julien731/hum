import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../helpers.js";
import { forbiddenPaths } from "./forbidden.js";

describe("auto-loaded folders", () => {
  it("the check catches each forbidden location", () => {
    expect(
      forbiddenPaths([
        ".claude/skills/x/SKILL.md",
        ".claude/settings.json",
        "test/fixtures/a/.agents/skills/x/SKILL.md",
        ".codex/agents/x.toml",
        ".opencode/plugins/hum.js",
        "opencode.json",
        "plugin/skills/doctor/SKILL.md",
      ]),
    ).toEqual([
      ".claude/skills/x/SKILL.md",
      "test/fixtures/a/.agents/skills/x/SKILL.md",
      ".codex/agents/x.toml",
      ".opencode/plugins/hum.js",
      "opencode.json",
    ]);
  });

  it("the repository has none of them", () => {
    const output = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(forbiddenPaths(output.split("\n").filter(Boolean))).toEqual([]);
  });
});

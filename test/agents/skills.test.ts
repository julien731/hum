import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HEADLESS_SKILLS, readSkill, skillsFolder } from "../../src/agents/skills.js";
import { repoRoot } from "../helpers.js";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A scratch folder holding these folders. */
function scratch(...inside: string[]): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "hum-skills-")));
  folders.push(folder);
  for (const each of inside) mkdirSync(join(folder, each), { recursive: true });
  return folder;
}

describe("the skills a headless run is given", () => {
  it("are the review's and the QA pass's", () => {
    expect(HEADLESS_SKILLS).toEqual(["review", "qa"]);
  });

  it("are next to the built CLI's folder in the plugin", () => {
    const plugin = scratch("scripts", "skills");

    expect(skillsFolder(join(plugin, "scripts"))).toBe(join(plugin, "skills"));
  });

  it("are under plugin/ when the source runs", () => {
    const repository = scratch("src/agents", "plugin/skills");

    expect(skillsFolder(join(repository, "src/agents"))).toBe(join(repository, "plugin/skills"));
  });

  it("are nowhere when neither folder is there", () => {
    expect(skillsFolder(join(scratch("scripts"), "scripts"))).toBeUndefined();
  });

  it.each(HEADLESS_SKILLS)("holds the %s skill the plugin ships, read from the source", (name) => {
    const text = readSkill(name);

    expect(text).toMatch(new RegExp(`^---\\nname: ${name}\\n`));
    expect(skillsFolder(join(repoRoot, "src/agents"))).toBe(join(repoRoot, "plugin/skills"));
  });

  it("reads a skill from the folder it is told to start from", () => {
    const plugin = scratch("scripts", "skills/qa");
    writeFileSync(join(plugin, "skills/qa/SKILL.md"), "---\nname: qa\n---\n\nRun it.\n");

    expect(readSkill("qa", join(plugin, "scripts"))).toBe("---\nname: qa\n---\n\nRun it.\n");
  });

  it("refuses when the plugin lacks the skill, or has no skills at all", () => {
    const plugin = scratch("scripts", "skills/qa");
    const message = "Hum's `review` skill isn't where the plugin keeps its skills. Install Hum again.";

    expect(() => readSkill("review", join(plugin, "scripts"))).toThrow(message);
    expect(() => readSkill("review", join(scratch("scripts"), "scripts"))).toThrow(message);
  });
});

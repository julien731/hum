// The reviewer's and the checker's instructions are skills of the plugin the CLI ships in, read
// from there at each run (M2/TD-11).

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HEADLESS_SKILLS = ["review", "qa"] as const;
export type HeadlessSkill = (typeof HEADLESS_SKILLS)[number];

/**
 * The plugin's `skills/` folder, from the folder of the running code: next to `scripts/` for the
 * built CLI, and under `plugin/` for the source.
 */
export function skillsFolder(from: string): string | undefined {
  return [join(from, "../skills"), join(from, "../../plugin/skills")].find((folder) => existsSync(folder));
}

/** Throws when the plugin holds no such skill: an installation without it is broken. */
export function readSkill(name: HeadlessSkill, from = dirname(fileURLToPath(import.meta.url))): string {
  const folder = skillsFolder(from);
  const file = folder === undefined ? undefined : join(folder, name, "SKILL.md");
  if (file === undefined || !existsSync(file)) {
    throw new Error(`Hum's \`${name}\` skill isn't where the plugin keeps its skills. Install Hum again.`);
  }
  return readFileSync(file, "utf8");
}

// Only plugin/ ships, and only what users need from it.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { HEADLESS_SKILLS } from "../../src/agents/skills.js";
import { pluginRoot, repoRoot } from "../helpers.js";

const ALLOWED = [
  /^package\.json$/,
  /^README\.md$/,
  /^LICENSE$/,
  /^\.claude-plugin\/plugin\.json$/,
  /^opencode\/server\.js$/,
  /^hooks\/hooks\.json$/,
  /^scripts\/hum\.js$/,
  /^skills\/[a-z0-9-]+\/[^/]+$/,
  /^skills\/[a-z0-9-]+\/(references|assets)\/.+$/,
  /^agents\/[a-z0-9-]+\.md$/,
];

let files: string[] = [];

beforeAll(() => {
  if (!existsSync(join(pluginRoot, "scripts/hum.js"))) {
    execFileSync("node", ["tools/build.mjs"], { cwd: repoRoot, stdio: "ignore" });
  }
  const output = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: pluginRoot,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  files = (JSON.parse(output)[0].files as Array<{ path: string }>).map((file) => file.path).sort();
}, 60_000);

describe("npm package contents", () => {
  it("contains only files users need", () => {
    const unexpected = files.filter((file) => !ALLOWED.some((pattern) => pattern.test(file)));
    expect(unexpected).toEqual([]);
  });

  it("contains the CLI, the manifests, the hooks, the OpenCode entry file and every skill", () => {
    expect(files).toContain("hooks/hooks.json");
    expect(files).toContain("scripts/hum.js");
    expect(files).toContain("package.json");
    expect(files).toContain(".claude-plugin/plugin.json");
    expect(files).toContain("opencode/server.js");
    expect(files).toContain("skills/doctor/SKILL.md");
    expect(files).toContain("skills/next/SKILL.md");
    expect(files).toContain("skills/build/SKILL.md");
    expect(files).toContain("skills/build/references/plan-template.md");
    expect(files).toContain("skills/build/references/step-list.md");
    expect(files).toContain("skills/build/references/reasoning.md");
    expect(files).toContain("skills/review/SKILL.md");
    expect(files).toContain("skills/qa/SKILL.md");
    expect(files).toContain("skills/spec/SKILL.md");
    expect(files).toContain("skills/spec/references/spec-template.md");
    expect(files).toContain("skills/spec/references/step-list.md");
    expect(files).toContain("skills/plan/SKILL.md");
    expect(files).toContain("skills/plan/references/plan-template.md");
    expect(files).toContain("skills/plan/references/step-list.md");
  });

  it("contains the skills the CLI reads when it starts a run with nobody in the session", () => {
    expect(HEADLESS_SKILLS.length).toBeGreaterThan(0);
    for (const name of HEADLESS_SKILLS) expect(files).toContain(`skills/${name}/SKILL.md`);
  });

  it("the built CLI runs and prints its version", () => {
    const version = execFileSync("node", [join(pluginRoot, "scripts/hum.js"), "--version"], { encoding: "utf8" });
    expect(version.trim()).toBe("0.0.0-dev");
  });
});

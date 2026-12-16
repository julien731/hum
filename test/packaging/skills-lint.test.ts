// Every skill must work unchanged in Claude Code, Codex CLI and OpenCode.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ROLES } from "../../src/model/roles.js";
import { pluginRoot, repoRoot } from "../helpers.js";
import { leanProblems } from "./skill-rules.js";

const skillsDir = join(pluginRoot, "skills");
const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const path = join(skillsDir, entry.name, "SKILL.md");
    return { folder: entry.name, path, text: existsSync(path) ? readFileSync(path, "utf8") : "" };
  });

function frontmatter(text: string): Map<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const fields = new Map<string, string>();
  for (const line of match?.[1]?.split("\n") ?? []) {
    const colon = line.indexOf(":");
    if (colon > 0) fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return fields;
}

/** The role a skill declares in `metadata.hum-role`, or undefined. */
function declaredRole(text: string): unknown {
  const yaml = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  return (parse(yaml) as { metadata?: Record<string, unknown> } | null)?.metadata?.["hum-role"];
}

// Paths a skill gives the model, relative to the skill's folder: `<skill folder>/../../scripts/hum.js`.
const CLI_PATH = /<skill folder>\/([^\s`]+)/g;

describe("skills", () => {
  it("there is at least one skill", () => {
    expect(skills.length).toBeGreaterThan(0);
  });

  it("reads the role a skill declares", () => {
    expect(declaredRole("---\nname: x\nmetadata:\n  hum-role: fast-cheap\n---\n")).toBe("fast-cheap");
    expect(declaredRole("---\nname: x\n---\n")).toBeUndefined();
  });

  describe("written lean", () => {
    const fixture = (name: string) =>
      readFileSync(join(repoRoot, "test/packaging/fixtures/skills", name, "SKILL.md"), "utf8");

    it("refuses an instruction in capitals, and leaves capitals in code alone", () => {
      expect(leanProblems(fixture("shouting"))).toEqual(['an instruction in capitals: "MUST"']);
      expect(leanProblems("Read the README, then print JSON with the CLI. `NEVER` is a name here.")).toEqual([]);
      expect(leanProblems("READ THIS FIRST")).toEqual(['an instruction in capitals: "READ THIS FIRST"']);
    });

    it("refuses a prompted self-check", () => {
      expect(leanProblems(fixture("self-check"))).toEqual(['a prompted self-check: "double-check"']);
      expect(leanProblems("Then review your own changes.")).toEqual([
        'a prompted self-check: "review your own changes"',
      ]);
      expect(leanProblems("Run the project's checks and fix what fails.")).toEqual([]);
    });
  });

  describe.each(skills)("$folder", ({ folder, path, text }) => {
    const fields = frontmatter(text);

    it("has a SKILL.md with frontmatter", () => {
      expect(existsSync(path)).toBe(true);
      expect(text).toMatch(/^---\n[a-z-]+:/);
    });

    it("has a name matching its folder and a description, each on one line", () => {
      expect(fields.get("name")).toBe(folder);
      expect(fields.get("description")?.length ?? 0).toBeGreaterThan(20);
      expect(folder).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    });

    it("declares a known role, if it declares one", () => {
      const role = declaredRole(text);
      if (role !== undefined) expect(ROLES).toContain(role);
    });

    it("doesn't rely on features only one tool has", () => {
      expect(text).not.toMatch(/\$\{CLAUDE_[A-Z_]+\}/);
      expect(text).not.toMatch(/!`/);
    });

    it("points at the bundled CLI by a path that resolves from its own folder", () => {
      for (const [, relative] of text.matchAll(CLI_PATH)) {
        expect(resolve(skillsDir, folder, relative ?? "")).toBe(join(pluginRoot, "scripts/hum.js"));
      }
    });

    it("is written lean: no instruction in capitals, no prompted self-check", () => {
      expect(leanProblems(text)).toEqual([]);
    });

    it("declares allowed-tools if it runs a command", () => {
      if (/\bnode\b/.test(text.replace(/^---[\s\S]*?---/, ""))) {
        expect(fields.get("allowed-tools")).toContain("Bash(node:");
      }
    });
  });
});

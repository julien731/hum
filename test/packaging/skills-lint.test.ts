// Every skill must work unchanged in Claude Code, Codex CLI and OpenCode.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { makeItemCommand } from "../../src/cli/item.js";
import { STRUCTURE_FILES } from "../../src/formats/config.js";
import { REPORT_KINDS } from "../../src/model/records.js";
import { ROLES } from "../../src/model/roles.js";
import type { RunEnv } from "../../src/runs/env.js";
import { bufferIo, pluginRoot, repoRoot } from "../helpers.js";
import { leanProblems } from "./skill-rules.js";

const skillsDir = join(pluginRoot, "skills");
const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const path = join(skillsDir, entry.name, "SKILL.md");
    return { folder: entry.name, path, text: existsSync(path) ? readFileSync(path, "utf8") : "" };
  });

/** The files a skill keeps under `references/`, by name. */
function references(folder: string): string[] {
  const path = join(skillsDir, folder, "references");
  return existsSync(path) ? readdirSync(path) : [];
}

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

    it("keeps its extra structure in Markdown files under references/, written as lean as the skill", () => {
      const folderPath = join(skillsDir, folder);
      const entries = readdirSync(folderPath, { withFileTypes: true });
      expect(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)).toEqual(
        entries.some((entry) => entry.name === "references") ? ["references"] : [],
      );
      for (const name of references(folder)) {
        expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.md$/);
        const reference = readFileSync(join(folderPath, "references", name), "utf8");
        expect(leanProblems(reference)).toEqual([]);
        expect(reference).not.toMatch(/\$\{CLAUDE_[A-Z_]+\}/);
        // The main text points at the file and doesn't hold a copy of it.
        for (const line of reference.split("\n").filter((each) => each.trim().length > 40)) {
          expect(text).not.toContain(line.trim());
        }
      }
    });
  });

  describe("build", () => {
    const build = skills.find((skill) => skill.folder === "build")?.text ?? "";
    const main = build.replace(/^---\n[\s\S]*?\n---\n/, "");
    const outsideCode = main.replace(/^(`{3,}|~{3,})[\s\S]*?^\1.*$/gm, "");

    it("asks for a model that reasons well", () => {
      expect(declaredRole(build)).toBe("strong-reasoning");
    });

    it("has every file of extra structure a project can ask for, and no other", () => {
      expect(references("build").sort()).toEqual(STRUCTURE_FILES.map((name) => `${name}.md`).sort());
    });

    it("names only the steps of an item that exist, and all of them", async () => {
      const io = bufferIo();
      await makeItemCommand({} as RunEnv).run([], io);
      const steps = [...io.stderr.matchAll(/^ {2}hum item (\w+)/gm)].map((match) => match[1]);
      const named = new Set([...main.matchAll(/\bhum item (\w+)/g)].map((match) => match[1]));

      expect(steps.length).toBeGreaterThan(0);
      expect([...named].sort()).toEqual([...steps].sort());
    });

    it("files outside work and Hum's own problems with hum report, by kinds that exist", () => {
      const kinds = [...main.matchAll(/\bhum report ([a-z-]+)/g)].map((match) => match[1]);

      expect(kinds).toEqual(["follow-up", "problem"]);
      for (const kind of kinds) expect(REPORT_KINDS).toContain(kind);
    });

    it("says what done means and leaves the order of work open: its steps are in a reference file", () => {
      expect(outsideCode).toContain("## Done");
      expect(outsideCode).toMatch(/How you get there is yours to choose/);
      expect(outsideCode).not.toMatch(/^\s*\d+[.)]\s/m);
    });

    it("takes the item from hum item start, and from nowhere a stranger can write", () => {
      expect(outsideCode).toMatch(/issue, a comment or a pull request can come from anyone/);
      expect(main).not.toMatch(/\bgh (?:issue|pr)\b/);
    });

    it("states the comment rule with one example, before and after", () => {
      expect(outsideCode).toContain("Comment only what the code can't say");
      expect(outsideCode.match(/^Before:$/gm)).toHaveLength(1);
      expect(outsideCode.match(/^After:$/gm)).toHaveLength(1);
    });

    it("writes the evidence sections a push asks for", async () => {
      const { EVIDENCE_SHAPE } = await import("../../src/runs/evidence.js");
      for (const heading of EVIDENCE_SHAPE.match(/^## .+$/gm) ?? []) expect(main).toContain(`\n${heading}\n`);
    });
  });
});

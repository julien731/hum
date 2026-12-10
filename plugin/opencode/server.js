// OpenCode entry point for Hum (OpenCode 2.x).
//
// Claude Code and Codex CLI read plugin/skills/ on their own. OpenCode doesn't,
// so this file registers the same skills, and any agents in plugin/agents/,
// with an "hum-" prefix: skills aren't namespaced in OpenCode.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Splits a Markdown file into its frontmatter fields and its body.
 * Only single-line `key: value` fields are read; that is all skills and
 * agents use, and the skill lint test enforces it.
 * @param {string} text
 * @returns {{ fields: Record<string, string>, body: string }}
 */
function parseMarkdown(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  /** @type {Record<string, string>} */
  const fields = {};
  if (match) {
    for (const line of match[1].split(/\r?\n/)) {
      const colon = line.indexOf(":");
      if (colon > 0 && !line.startsWith(" ")) {
        const value = line.slice(colon + 1).trim();
        fields[line.slice(0, colon).trim()] = value.replace(/^(["'])(.*)\1$/, "$2");
      }
    }
  }
  return { fields, body: (match ? text.slice(match[0].length) : text).trim() };
}

async function loadSkills() {
  const dir = join(root, "skills");
  const skills = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name, "SKILL.md");
    if (!entry.isDirectory() || !existsSync(path)) continue;
    const { fields, body } = parseMarkdown(await readFile(path, "utf8"));
    skills.push({
      id: `hum-${entry.name}`,
      name: `hum-${fields.name ?? entry.name}`,
      description: fields.description ?? "",
      path,
      content: body,
    });
  }
  return skills;
}

async function loadAgents() {
  const dir = join(root, "agents");
  if (!existsSync(dir)) return [];
  const agents = [];
  for (const file of await readdir(dir)) {
    if (!file.endsWith(".md")) continue;
    const { fields, body } = parseMarkdown(await readFile(join(dir, file), "utf8"));
    agents.push({
      name: `hum-${file.slice(0, -3)}`,
      description: fields.description ?? "",
      system: body,
    });
  }
  return agents;
}

export default {
  id: "hum",
  async setup(ctx) {
    const skills = await loadSkills();
    await ctx.skill.transform((editor) => {
      for (const skill of skills) editor.add(skill);
    });

    const agents = await loadAgents();
    if (agents.length > 0) {
      await ctx.agent.transform((editor) => {
        for (const { name, description, system } of agents) {
          editor.update(name, (agent) => {
            agent.description = description;
            agent.mode = "subagent";
            agent.system = system;
          });
        }
      });
    }
  },
};

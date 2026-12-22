// OpenCode entry point for Hum (OpenCode 2.x).
//
// Claude Code and Codex CLI read plugin/skills/ on their own. OpenCode doesn't,
// so this file registers the same skills, and any agents in plugin/agents/,
// with an "hum-" prefix: skills aren't namespaced in OpenCode.
//
// It also registers the hooks the other two tools read from plugin/hooks/hooks.json.
// All three run `hum hook`, which decides what to say.

import { spawn } from "node:child_process";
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

const HOOK_TIMEOUT_MS = 10_000;

/**
 * Sends `hum hook` an event in the shape Claude Code and Codex CLI send theirs, and resolves to its
 * answer. Undefined when it has nothing to say, or when it couldn't run: a hook never stops a session.
 * @param {Record<string, unknown>} event
 * @returns {Promise<{ additionalContext?: string, permissionDecision?: string, permissionDecisionReason?: string } | undefined>}
 */
function humHook(event) {
  const script = join(root, "scripts/hum.js");
  if (!existsSync(script)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    // Node from the PATH, as the skills run the CLI: inside OpenCode, `process.execPath` is OpenCode.
    const child = spawn("node", [script, "hook", "--opencode"], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: HOOK_TIMEOUT_MS,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", () => resolve(undefined));
    child.on("close", () => {
      try {
        resolve(JSON.parse(output).hookSpecificOutput);
      } catch {
        resolve(undefined);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(event));
  });
}

/** What OpenCode calls a tool, in the names the other two tools give `hum hook`. */
const TOOL_NAMES = { shell: "Bash", write: "Write" };

/**
 * The budget line before every model request, which covers the start of a session and each turn, and
 * a refusal of tool calls once a limit is reached.
 */
async function registerHooks(ctx) {
  // The session's folder, not a command's: the item is the one the session's checkout is on.
  const folder = () => ctx.location?.directory ?? process.cwd();
  await ctx.session?.hook?.("context", async (e) => {
    const model = e.model ? `${e.model.providerID}/${e.model.id}` : undefined;
    const answer = await humHook({
      hook_event_name: "UserPromptSubmit",
      session_id: e.sessionID,
      cwd: folder(),
      ...(model ? { model } : {}),
    });
    if (answer?.additionalContext) e.system.push({ type: "text", text: answer.additionalContext });
  });
  await ctx.tool?.hook?.("execute.before", async (e) => {
    const answer = await humHook({
      hook_event_name: "PreToolUse",
      session_id: e.sessionID,
      cwd: folder(),
      tool_name: TOOL_NAMES[e.tool] ?? e.tool,
      tool_input: typeof e.input?.command === "string" ? { command: e.input.command } : {},
    });
    if (answer?.permissionDecision === "deny") throw new Error(answer.permissionDecisionReason);
  });
}

export default {
  id: "hum",
  async setup(ctx) {
    await registerHooks(ctx);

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

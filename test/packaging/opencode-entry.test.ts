import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { pluginRoot } from "../helpers.js";

type Hook = (event: Record<string, unknown>) => unknown;

/** The folder OpenCode says the session works in, which isn't always the one its process started in. */
const SESSION_FOLDER = "/work/recipe-box";

interface Registered {
  skills: Array<{ id: string; name: string; description: string; path: string; content: string }>;
  agents: Map<string, Record<string, unknown>>;
  agentTransforms: number;
  /** The hooks by what they are registered on, as `session context` or `tool execute.before`. */
  hooks: Map<string, Hook>;
}

/** A stand-in for the `ctx` OpenCode passes to a plugin's setup, recording what gets registered. */
function fakeContext(registered: Registered, options: { hooks?: boolean } = {}) {
  const hookOn = (kind: string) => ({
    hook: async (name: string, fn: Hook) => {
      registered.hooks.set(`${kind} ${name}`, fn);
    },
  });
  return {
    ...(options.hooks === false
      ? {}
      : { session: hookOn("session"), tool: hookOn("tool"), location: { directory: SESSION_FOLDER } }),
    skill: {
      transform: async (fn: (editor: { add: (skill: Registered["skills"][number]) => void }) => void) => {
        fn({ add: (skill) => registered.skills.push(skill) });
      },
    },
    agent: {
      transform: async (
        fn: (editor: { update: (name: string, edit: (a: Record<string, unknown>) => void) => void }) => void,
      ) => {
        registered.agentTransforms++;
        fn({
          update: (name, edit) => {
            const agent = registered.agents.get(name) ?? {};
            edit(agent);
            registered.agents.set(name, agent);
          },
        });
      },
    },
  };
}

async function setupFrom(root: string, options: { hooks?: boolean } = {}): Promise<Registered> {
  const module = await import(pathToFileURL(join(root, "opencode/server.js")).href);
  const registered: Registered = { skills: [], agents: new Map(), agentTransforms: 0, hooks: new Map() };
  expect(module.default.id).toBe("hum");
  await module.default.setup(fakeContext(registered, options));
  return registered;
}

/**
 * A copy of the plugin whose CLI is a stand-in: it keeps what it was sent, and answers the way
 * `hum hook` does for a session at a limit. A command holding "quiet" gets no answer.
 */
function pluginWithStandInCli(): string {
  const root = mkdtempSync(join(tmpdir(), "hum-opencode-"));
  temps.push(root);
  cpSync(join(pluginRoot, "opencode"), join(root, "opencode"), { recursive: true });
  cpSync(join(pluginRoot, "skills"), join(root, "skills"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  mkdirSync(join(root, "scripts"));
  writeFileSync(
    join(root, "scripts/hum.js"),
    `import { appendFileSync, readFileSync } from "node:fs";
const event = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(new URL("./received.jsonl", import.meta.url), JSON.stringify({ args: process.argv.slice(2), event }) + "\\n");
if (JSON.stringify(event).includes("quiet")) process.exit(0);
const answer = event.hook_event_name === "PreToolUse"
  ? { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "SL-2 reached its limit." }
  : { hookEventName: event.hook_event_name, additionalContext: "Budget for SL-2: time 1h of 6h" };
console.log(JSON.stringify({ hookSpecificOutput: answer }));
`,
  );
  return root;
}

const received = (root: string) =>
  readFileSync(join(root, "scripts/received.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("OpenCode entry file", () => {
  it("registers exactly the skills in plugin/skills, prefixed hum-", async () => {
    const registered = await setupFrom(pluginRoot);
    const folders = readdirSync(join(pluginRoot, "skills")).sort();
    expect(registered.skills.map((s) => s.id).sort()).toEqual(folders.map((f) => `hum-${f}`));
    for (const skill of registered.skills) {
      expect(skill.path).toBe(join(pluginRoot, "skills", skill.id.slice(4), "SKILL.md"));
      expect(skill.description.length).toBeGreaterThan(0);
      expect(skill.content).not.toMatch(/^---/);
    }
  });

  it("registers nothing as agents when plugin/agents doesn't exist", async () => {
    const registered = await setupFrom(pluginRoot);
    expect(registered.agentTransforms).toBe(0);
  });

  it("registers every agent in plugin/agents as a hum- subagent", async () => {
    const root = mkdtempSync(join(tmpdir(), "hum-opencode-"));
    temps.push(root);
    cpSync(join(pluginRoot, "opencode"), join(root, "opencode"), { recursive: true });
    cpSync(join(pluginRoot, "skills"), join(root, "skills"), { recursive: true });
    writeFileSync(join(root, "package.json"), '{"type":"module"}');
    mkdirSync(join(root, "agents"));
    writeFileSync(
      join(root, "agents/checker.md"),
      "---\nname: checker\ndescription: Checks things\n---\n\nYou check things.\n",
    );
    writeFileSync(join(root, "agents/notes.txt"), "not an agent");

    const registered = await setupFrom(root);
    expect([...registered.agents.keys()]).toEqual(["hum-checker"]);
    expect(registered.agents.get("hum-checker")).toEqual({
      description: "Checks things",
      mode: "subagent",
      system: "You check things.",
    });
  });

  it("registers a hook before every model request and one before every tool call", async () => {
    const registered = await setupFrom(pluginRoot);
    expect([...registered.hooks.keys()].sort()).toEqual(["session context", "tool execute.before"]);
  });

  it("still loads in an OpenCode that has no hooks to register", async () => {
    const registered = await setupFrom(pluginRoot, { hooks: false });
    expect(registered.hooks.size).toBe(0);
    expect(registered.skills.length).toBeGreaterThan(0);
  });

  it("puts what `hum hook` answers in front of the model, at every request", async () => {
    const root = pluginWithStandInCli();
    const context = (await setupFrom(root)).hooks.get("session context");
    const system: Array<{ type: string; text: string }> = [];

    await context?.({ sessionID: "ses_1", model: { providerID: "openrouter", id: "z-ai/glm-5.3-flash" }, system });

    expect(system).toEqual([{ type: "text", text: "Budget for SL-2: time 1h of 6h" }]);
    expect(received(root)).toEqual([
      {
        args: ["hook", "--opencode"],
        event: {
          hook_event_name: "UserPromptSubmit",
          session_id: "ses_1",
          cwd: SESSION_FOLDER,
          model: "openrouter/z-ai/glm-5.3-flash",
        },
      },
    ]);
  });

  it("adds nothing when `hum hook` has nothing to say", async () => {
    const root = pluginWithStandInCli();
    const context = (await setupFrom(root)).hooks.get("session context");
    const system: unknown[] = [];
    await context?.({ sessionID: "quiet", system });
    expect(system).toEqual([]);
    expect(received(root)[0].event).not.toHaveProperty("model");
  });

  it("refuses a tool call with the reason `hum hook` gives, in the names the other tools use", async () => {
    const root = pluginWithStandInCli();
    const refuse = (await setupFrom(root)).hooks.get("tool execute.before");

    await expect(
      refuse?.({ sessionID: "ses_1", tool: "shell", input: { command: "npm test", workdir: "/tmp" } }),
    ).rejects.toThrow("SL-2 reached its limit.");
    await expect(refuse?.({ sessionID: "ses_1", tool: "write", input: { path: "src/list.ts" } })).rejects.toThrow(
      "SL-2 reached its limit.",
    );
    await expect(refuse?.({ sessionID: "ses_1", tool: "execute", input: {} })).rejects.toThrow(
      "SL-2 reached its limit.",
    );

    expect(received(root).map((sent) => sent.event)).toEqual([
      {
        hook_event_name: "PreToolUse",
        session_id: "ses_1",
        cwd: SESSION_FOLDER,
        tool_name: "Bash",
        tool_input: { command: "npm test" },
      },
      { hook_event_name: "PreToolUse", session_id: "ses_1", cwd: SESSION_FOLDER, tool_name: "Write", tool_input: {} },
      { hook_event_name: "PreToolUse", session_id: "ses_1", cwd: SESSION_FOLDER, tool_name: "execute", tool_input: {} },
    ]);
  });

  it("lets a tool call through when `hum hook` has nothing to say", async () => {
    const root = pluginWithStandInCli();
    const refuse = (await setupFrom(root)).hooks.get("tool execute.before");
    await expect(
      refuse?.({ sessionID: "ses_1", tool: "shell", input: { command: "echo quiet" } }),
    ).resolves.toBeUndefined();
  });

  it("never stops a session when the CLI isn't there or fails", async () => {
    const root = pluginWithStandInCli();
    const registered = await setupFrom(root);
    writeFileSync(join(root, "scripts/hum.js"), "process.exit(3);\n");
    const system: unknown[] = [];
    await registered.hooks.get("session context")?.({ sessionID: "ses_1", system });
    await registered.hooks.get("tool execute.before")?.({
      sessionID: "ses_1",
      tool: "shell",
      input: { command: "npm test" },
    });
    rmSync(join(root, "scripts/hum.js"));
    await registered.hooks.get("session context")?.({ sessionID: "ses_1", system });
    await registered.hooks.get("tool execute.before")?.({
      sessionID: "ses_1",
      tool: "shell",
      input: { command: "npm test" },
    });
    expect(system).toEqual([]);
  });
});

import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { pluginRoot } from "../helpers.js";

interface Registered {
  skills: Array<{ id: string; name: string; description: string; path: string; content: string }>;
  agents: Map<string, Record<string, unknown>>;
  agentTransforms: number;
}

/** A stand-in for the `ctx` OpenCode passes to a plugin's setup, recording what gets registered. */
function fakeContext(registered: Registered) {
  return {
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

async function setupFrom(root: string): Promise<Registered> {
  const module = await import(pathToFileURL(join(root, "opencode/server.js")).href);
  const registered: Registered = { skills: [], agents: new Map(), agentTransforms: 0 };
  expect(module.default.id).toBe("hum");
  await module.default.setup(fakeContext(registered));
  return registered;
}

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
});

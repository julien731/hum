// The sessions `npm run test:pairings` starts, with each tool's command replaced by the fake of the
// launcher's tests. No agent tool and no model is called.

import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runToEnd, SESSION_VARIABLES } from "../../src/agents/local.js";
import { repoRoot } from "../helpers.js";
import type { Tool } from "../tools/trial.mjs";
import { buildSessions } from "./sessions.mjs";

const FAKE = join(repoRoot, "test/agents/fake-tool.mjs");
const PLUGIN = join(repoRoot, "plugin");

const scratch: string[] = [];

afterEach(() => {
  for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(name: string): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), `hum-sessions-${name}-`)));
  scratch.push(made);
  return made;
}

/** The three tools' commands on the PATH are the fake, in a session of another tool, with a Codex login. */
function stage(play: { stdout?: string; hang?: boolean; child?: boolean } = {}) {
  const bin = folder("bin");
  for (const command of ["claude", "codex", "opencode"]) {
    writeFileSync(join(bin, command), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(join(bin, command), 0o755);
  }
  const login = folder("codex-login");
  writeFileSync(join(login, "auth.json"), "{}");
  const record = join(bin, "record.json");
  writeFileSync(join(bin, "play.json"), JSON.stringify(play));
  const outer = Object.fromEntries(SESSION_VARIABLES.map((name) => [name, "outer-session"]));
  const env = {
    ...process.env,
    ...outer,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    CODEX_HOME: login,
    FAKE_RECORD: record,
    FAKE_PLAY: join(bin, "play.json"),
  };
  const start = buildSessions({ plugin: PLUGIN, temp: folder, runToEnd });
  const cwd = folder("project");
  return {
    cwd,
    login,
    session: (tool: Tool, timeoutMs = 20_000) => start({ tool, model: "a-model", item: "RB-1", cwd, env, timeoutMs }),
    recorded: () =>
      JSON.parse(readFileSync(record, "utf8")) as { args: string[]; cwd: string; env: object; child?: number },
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 100 && alive(pid); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  return !alive(pid);
}

// The fake is put on the PATH by a shell script.
describe.skipIf(process.platform === "win32")("a build session of the pairing trial", () => {
  it.each([
    ["claude", ["--model", "a-model"], "/hum:build RB-1\n"],
    ["codex", ["-m", "a-model"], "$hum:build RB-1\n"],
    ["opencode", ["-m", "a-model"], "Use the hum-build skill for RB-1.\n"],
  ] as const)("asks %s for the build skill on the model named, in the project's folder", async (tool, model, asked) => {
    const { cwd, session, recorded } = stage({ stdout: '{"type":"result"}\n' });

    const ended = await session(tool);

    expect(ended).toMatchObject({ code: 0, stdout: '{"type":"result"}\n', stderr: "" });
    expect(recorded().cwd).toBe(cwd);
    expect(recorded().args.join(" ")).toContain(model.join(" "));
    expect(recorded().args.some((arg) => arg.startsWith(asked))).toBe(true);
    // A session inside another tool's session isn't taken for that one.
    expect(recorded().env).toEqual({});
  });

  it("leaves the person's own Codex home as it is, and points OpenCode at the plugin from the project", async () => {
    const { cwd, login, session } = stage();

    await session("codex");
    await session("opencode");

    expect(readdirSync(login)).toEqual(["auth.json"]);
    expect(JSON.parse(readFileSync(join(cwd, "opencode.json"), "utf8"))).toEqual({ plugins: [PLUGIN] });
  });

  it("stops a session at its time limit, with the command it had started", async () => {
    const { session, recorded } = stage({ hang: true, child: true });
    const since = Date.now();

    const ended = await session("claude", 600);

    expect(ended.code).toBeNull();
    expect(ended.stderr).toContain("[timed out]");
    expect(ended.output).toContain("[timed out]");
    expect(Date.now() - since).toBeLessThan(10_000);
    expect(await gone(recorded().child ?? 0)).toBe(true);
  });

  it("returns a tool that can't be started as a session that failed, with why", async () => {
    const start = buildSessions({ plugin: PLUGIN, temp: folder, runToEnd });

    const ended = await start({
      tool: "claude",
      model: "a-model",
      item: "RB-1",
      cwd: folder("project"),
      env: { PATH: folder("empty") },
      timeoutMs: 20_000,
    });

    expect(ended.code).toBeNull();
    expect(ended.stderr).toContain("couldn't be started");
  });
});

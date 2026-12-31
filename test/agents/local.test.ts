// The launcher with each tool's command replaced by a fake, which writes down how it was started and
// plays what the tool printed during the spike. No agent tool and no model is called.

import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LaunchRequest } from "../../src/agents/launcher.js";
import { type LocalLauncherOptions, localLauncher, runToEnd, SESSION_VARIABLES } from "../../src/agents/local.js";
import { AGENT_TOOLS, type AgentTool } from "../../src/model/roles.js";
import { repoRoot } from "../helpers.js";
import { CLAUDE_CODE, CODEX, OPENCODE } from "./outputs.js";

const FAKE = join(repoRoot, "test/agents/fake-tool.mjs");
const PROMPT = 'Read word.txt, then say the word.\nIt has "quotes" and $HOME in it.';

interface Play {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Never ends by itself. */
  hang?: boolean;
  ignoreTerm?: boolean;
  /** Starts a command of its own, which never ends by itself either. A stubborn one doesn't stop when told to. */
  child?: boolean | "stubborn";
  /** Runs a `hum` that has a tool in a group of its own, and gives that tool this long to stop before it kills it. */
  hum?: { graceMs: number };
  /** Starts a command in a group of its own, and stops it when told to stop, as a `hum` that runs a tool does. */
  apart?: boolean;
  versionCode?: number;
}

interface Recorded {
  args: string[];
  cwd: string;
  env: Record<string, string>;
  stdin: string;
  child?: number;
  apart?: number;
}

const scratch: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(name: string): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), `hum-agents-${name}-`)));
  scratch.push(made);
  return made;
}

/** A launcher whose three tools are the fake, in a session of another tool. */
function stage(play: Play = {}, options: LocalLauncherOptions = {}) {
  const dir = folder("stage");
  const cwd = folder("project");
  const record = join(dir, "record.json");
  writeFileSync(join(dir, "play.json"), JSON.stringify(play));
  const outer = Object.fromEntries(SESSION_VARIABLES.map((name) => [name, "outer-session"]));
  const launcher = localLauncher({
    commands: Object.fromEntries(AGENT_TOOLS.map((tool) => [tool, [process.execPath, FAKE]])),
    env: { ...process.env, ...outer, FAKE_RECORD: record, FAKE_PLAY: join(dir, "play.json"), FAKE_KEPT: "kept" },
    graceMs: 200,
    ...options,
  });
  const request = (tool: AgentTool, more: Partial<LaunchRequest> = {}): LaunchRequest => ({
    tool,
    model: "a-model",
    cwd,
    prompt: PROMPT,
    write: false,
    timeoutMs: 20_000,
    ...more,
  });
  return {
    cwd,
    launcher,
    request,
    record,
    recorded: () => JSON.parse(readFileSync(record, "utf8")) as Recorded,
    started: () => existsSync(record),
  };
}

/** What a file holds, once something has written it. */
async function written(file: string): Promise<string> {
  for (let tries = 0; tries < 500 && !existsSync(file); tries++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  return readFileSync(file, "utf8");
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

const READ_ONLY_RULES = {
  permissions: [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
  ],
};

describe("the command line of each tool", () => {
  const alone = ["--permission-prompts", "none", "--setting-sources", "project,local", "--strict-mcp-config"];

  it("runs Claude Code without write access with only the tools that read and search", async () => {
    const { launcher, request, recorded, cwd } = stage({ stdout: CLAUDE_CODE.passed });

    await launcher.run(request("claude-code", { model: "haiku" }));

    expect(recorded()).toMatchObject({
      args: ["-p", PROMPT, "--model", "haiku", "--output-format", "json", "--tools", "Read,Glob,Grep", ...alone],
      cwd,
    });
  });

  it("runs Claude Code with write access by accepting edits and allowing commands", async () => {
    const { launcher, request, recorded, cwd } = stage({ stdout: CLAUDE_CODE.passed });

    await launcher.run(request("claude-code", { model: "haiku", write: true }));

    expect(recorded()).toMatchObject({
      args: [
        "-p",
        PROMPT,
        "--model",
        "haiku",
        "--output-format",
        "json",
        "--permission-mode",
        "acceptEdits",
        "--allowedTools",
        "Bash",
        ...alone,
      ],
      cwd,
    });
  });

  it.each([
    { write: false, sandbox: "read-only" },
    { write: true, sandbox: "workspace-write" },
  ])("runs Codex CLI in its $sandbox sandbox, told the folder", async ({ write, sandbox }) => {
    const { launcher, request, recorded, cwd } = stage({ stdout: CODEX.passed });

    await launcher.run(request("codex", { model: "gpt-6-luna", write }));

    expect(recorded().args).toEqual([
      "exec",
      "--json",
      "-m",
      "gpt-6-luna",
      "-s",
      sandbox,
      "-C",
      cwd,
      "--ephemeral",
      PROMPT,
    ]);
  });

  it("runs OpenCode without write access under rules that deny everything but reading", async () => {
    const { launcher, request, recorded, cwd } = stage({ stdout: OPENCODE.free });
    const model = "openrouter/z-ai/glm-5.3-flash";

    await launcher.run(request("opencode", { model }));

    const { args, env, cwd: where } = recorded();
    expect(args).toEqual(["run", "--standalone", "--auto", "--archived", "--format", "json", "-m", model, PROMPT]);
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "")).toEqual(READ_ONLY_RULES);
    expect(where).toBe(cwd);
  });

  it("runs OpenCode with write access by the same command, without those rules", async () => {
    const { launcher, request, recorded } = stage({ stdout: OPENCODE.free });
    const model = "opencode/deepseek-v4.1-flash-free";

    await launcher.run(request("opencode", { model, write: true }));

    const { args, env } = recorded();
    expect(args).toEqual(["run", "--standalone", "--auto", "--archived", "--format", "json", "-m", model, PROMPT]);
    expect(env).not.toHaveProperty("OPENCODE_CONFIG_CONTENT");
  });

  it.each(AGENT_TOOLS)("starts %s with nothing to read, outside the session Hum itself runs in", async (tool) => {
    const { launcher, request, recorded } = stage();

    await launcher.run(request(tool, { write: true }));

    expect(recorded().stdin).toBe("");
    expect(recorded().env).toEqual({ FAKE_KEPT: "kept" });
  });

  it("starts each tool by its own command when none is given in its place", async () => {
    const bin = folder("bin");
    const record = join(bin, "record.json");
    for (const command of ["claude", "codex", "opencode"]) {
      writeFileSync(join(bin, command), `#!/bin/sh\necho ${command} >> "${record}"\nexit 0\n`);
      chmodSync(join(bin, command), 0o755);
    }
    const launcher = localLauncher({ env: { PATH: `${bin}:${process.env.PATH ?? ""}` } });

    expect(AGENT_TOOLS.map((tool) => launcher.installed(tool))).toEqual([true, true, true]);
    expect(readFileSync(record, "utf8")).toBe("claude\ncodex\nopencode\n");
  });
});

describe("a run that passes", () => {
  it("returns Claude Code's answer, tokens and cost, and the time the launcher measured", async () => {
    const { launcher, request } = stage({ stdout: CLAUDE_CODE.passed });

    const result = await launcher.run(request("claude-code"));

    expect(result).toMatchObject({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 8, output: 458, cacheRead: 20768, cacheWrite: 499 },
      costUsd: 0.00053728,
    });
    // Not the 4161 ms the tool reported: the fake ends at once.
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.durationMs).not.toBe(4161);
  });

  it("returns Codex CLI's answer and tokens, with the cost not measured", async () => {
    const { launcher, request } = stage({
      stdout: CODEX.passed,
      stderr: "Reading additional input from stdin...\n",
    });

    const result = await launcher.run(request("codex"));

    expect(result).toMatchObject({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 38790, output: 139, reasoning: 0, cacheRead: 25744, cacheWrite: 0 },
    });
    expect(result).not.toHaveProperty("costUsd");
  });

  it("returns OpenCode's answer with its steps added up", async () => {
    const { launcher, request } = stage({ stdout: OPENCODE.throughOpenRouter });

    const result = await launcher.run(request("opencode"));

    expect(result).toMatchObject({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 1364, output: 131, reasoning: 162, cacheRead: 1152, cacheWrite: 0 },
    });
    expect(result.costUsd).toBeCloseTo(0.00038566, 10);
  });

  it("reads an output larger than a pipe holds", async () => {
    const event = `${JSON.stringify({ type: "item.completed", item: { type: "reasoning", text: "x".repeat(1000) } })}\n`;
    const { launcher, request } = stage({ stdout: event.repeat(2000) + CODEX.passed });

    expect(await launcher.run(request("codex"))).toMatchObject({ outcome: "completed", text: "The word is hum." });
  });

  it("leaves nothing behind in the temporary folder", async () => {
    const { launcher, request } = stage({ stdout: CODEX.passed });
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith("hum-agent-"));

    await launcher.run(request("codex"));

    expect(readdirSync(tmpdir()).filter((name) => name.startsWith("hum-agent-"))).toEqual(before);
  });
});

describe("a run that fails", () => {
  it.each([
    ["claude-code", CLAUDE_CODE.noSuchModel, "There's an issue with the selected model (no-such-model-xyz)."],
    ["codex", CODEX.noSuchModel, "The 'no-such-model-xyz' model is not supported."],
    ["opencode", OPENCODE.noSuchModel, "Model unavailable: opencode/no-such-model-xyz"],
  ] as const)("returns %s's failure as failed, with what the tool said", async (tool, stdout, error) => {
    const { launcher, request } = stage({ stdout, exitCode: 1 });

    const result = await launcher.run(request(tool));

    expect(result).toMatchObject({ outcome: "failed", error });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("never returns the answer of a tool that exited with an error, and says what it wrote of why", async () => {
    const { launcher, request } = stage({ stdout: CODEX.passed, stderr: "error: stream disconnected\n", exitCode: 1 });

    expect(await launcher.run(request("codex"))).toMatchObject({
      outcome: "failed",
      error: "`codex` ended with exit code 1:\nerror: stream disconnected",
      tokens: { input: 38790, output: 139 },
    });
  });

  it("returns a tool that can't be started as failed", async () => {
    const missing = join(folder("empty"), "no-such-command");
    const { launcher, request } = stage({}, { commands: { codex: [missing] } });

    const result = await launcher.run(request("codex"));

    expect(result).toMatchObject({ outcome: "failed", durationMs: expect.any(Number) });
    expect(result.outcome === "failed" && result.error).toContain(`\`${missing}\` couldn't be started:`);
  });

  it("returns a run whose output it has nowhere to keep as failed", async () => {
    const { launcher, request, started } = stage();
    const temporary = process.env.TMPDIR;
    process.env.TMPDIR = join(folder("empty"), "no-such-folder");
    try {
      expect(await launcher.run(request("codex"))).toMatchObject({ outcome: "failed", durationMs: 0 });
    } finally {
      if (temporary === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = temporary;
    }
    expect(started()).toBe(false);
  });

  it("returns a prompt no command line can carry as failed", async () => {
    const { launcher, request, started } = stage();

    const result = await launcher.run(request("codex", { prompt: "a\0b" }));

    expect(result).toMatchObject({ outcome: "failed" });
    expect(started()).toBe(false);
  });
});

describe("a run stopped at the time limit", () => {
  it.each([
    ["claude-code", "", {}],
    ["codex", CODEX.stopped, {}],
    [
      "opencode",
      OPENCODE.stopped,
      { tokens: { input: 1163, output: 47, reasoning: 74, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.00023495 },
    ],
  ] as const)("returns %s as timed out, with what it had reported by then", async (tool, stdout, reported) => {
    const { launcher, request, recorded } = stage({ stdout, hang: true, child: true });

    const result = await launcher.run(request(tool, { timeoutMs: 600 }));

    expect(result).toEqual({ outcome: "timed-out", durationMs: expect.any(Number), ...reported });
    expect(result.durationMs).toBeGreaterThanOrEqual(600);
    expect(result.durationMs).toBeLessThan(10_000);
    // The command the agent had started goes with it.
    expect(await gone(recorded().child ?? 0)).toBe(true);
  });

  it("kills a tool that doesn't stop when told to", async () => {
    const { launcher, request } = stage({ hang: true, ignoreTerm: true });

    const result = await launcher.run(request("codex", { timeoutMs: 600 }));

    expect(result).toMatchObject({ outcome: "timed-out" });
    expect(result.durationMs).toBeGreaterThanOrEqual(800);
    expect(result.durationMs).toBeLessThan(10_000);
  });
});

describe("a command stopped by the one that started it", () => {
  /** The fake run by itself, as a trial runs a session with a command line of its own. */
  function started(play: Play, stop: AbortSignal, graceMs = 200) {
    const dir = folder("stage");
    const record = join(dir, "record.json");
    writeFileSync(join(dir, "play.json"), JSON.stringify(play));
    const running = runToEnd({
      command: process.execPath,
      args: [FAKE, "a-prompt"],
      env: { ...process.env, FAKE_RECORD: record, FAKE_PLAY: join(dir, "play.json") },
      cwd: dir,
      timeoutMs: 20_000,
      graceMs,
      stop,
    });
    return { running, record, recorded: async () => JSON.parse(await written(record)) as Recorded };
  }

  it("ends with what it had printed and the command it had started, well before its time limit", async () => {
    const stop = new AbortController();
    const { running, recorded } = started({ stdout: "so far\n", hang: true, child: true }, stop.signal);
    const { child } = await recorded();

    stop.abort();
    const ended = await running;

    expect(ended).toMatchObject({ code: null, stdout: "so far\n", stopped: true, timedOut: false });
    expect(ended.durationMs).toBeLessThan(10_000);
    expect(await gone(child ?? 0)).toBe(true);
  });

  it("is killed when it doesn't stop when told to", async () => {
    const stop = new AbortController();
    const { running, recorded } = started({ hang: true, ignoreTerm: true }, stop.signal);
    await recorded();

    stop.abort();

    expect(await running).toMatchObject({ code: null, stopped: true });
  });

  it("leaves a `hum` the command was running the time to stop the tool it had started in a further group", async () => {
    const stop = new AbortController();
    const { running, record } = started({ hang: true, hum: { graceMs: 200 } }, stop.signal, 8000);
    const tool = Number(await written(`${record}.tool`));

    stop.abort();
    const ended = await running;

    expect(ended).toMatchObject({ stopped: true });
    expect(ended.durationMs).toBeLessThan(6000);
    expect(await gone(tool)).toBe(true);
  });

  it("kills what the command left running, once the grace is over", async () => {
    const stop = new AbortController();
    const { running, record, recorded } = started({ hang: true, child: "stubborn" }, stop.signal);
    await written(`${record}.ready`);
    const since = Date.now();

    stop.abort();
    const ended = await running;

    expect(ended).toMatchObject({ code: null, stopped: true });
    expect(Date.now() - since).toBeGreaterThanOrEqual(200);
    expect(await gone((await recorded()).child ?? 0)).toBe(true);
  });

  it("is stopped at once when it was to stop before it started", async () => {
    const { running } = started({ hang: true }, AbortSignal.abort());

    expect(await running).toMatchObject({ stopped: true, timedOut: false });
  });

  it("says that a command that ended by itself wasn't stopped", async () => {
    const { running } = started({ stdout: "done\n" }, new AbortController().signal);

    expect(await running).toMatchObject({ code: 0, stdout: "done\n", stopped: false, timedOut: false });
  });
});

describe("whether a tool is installed", () => {
  it("asks the tool's command for its version", () => {
    expect(stage().launcher.installed("claude-code")).toBe(true);
    expect(stage({ versionCode: 1 }).launcher.installed("claude-code")).toBe(false);
    expect(stage({}, { commands: { opencode: ["/no/such/command"] } }).launcher.installed("opencode")).toBe(false);
  });
});

describe("an interrupt", () => {
  /** Interrupts a run of the fake once it has started, with the signal Hum sends itself written down, not sent. */
  async function interrupt(play: Play, { graceMs = 200, wait = "" } = {}) {
    const { launcher, request, record, recorded, started } = stage(play, { graceMs });
    const before = process.listeners("SIGINT");
    const real = process.kill.bind(process);
    const signals: Array<string | number | undefined> = [];
    vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid !== process.pid) return real(pid, signal);
      signals.push(signal);
      return true;
    });

    const running = launcher.run(request("codex"));
    for (let tries = 0; tries < 500 && !started(); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    const waited = wait === "" ? "" : await written(`${record}${wait}`);
    const [passOn] = process.listeners("SIGINT").filter((listener) => !before.includes(listener));
    passOn?.("SIGINT");

    return { result: await running, signals, recorded, before, waited };
  }

  it("stops the tool and what it started, then reaches Hum itself", async () => {
    const { result, signals, recorded, before } = await interrupt({ hang: true, child: true });

    expect(result).toMatchObject({ outcome: "failed" });
    expect(signals).toEqual(["SIGINT"]);
    expect(await gone(recorded().child ?? 0)).toBe(true);
    expect(process.listeners("SIGINT")).toEqual(before);
  });

  it("leaves the tool the time to stop what it started in a group of its own", async () => {
    const { signals, recorded } = await interrupt({ hang: true, apart: true });

    expect(signals).toEqual(["SIGINT"]);
    expect(await gone(recorded().apart ?? 0)).toBe(true);
  });

  it("leaves a `hum` the tool was running the time to stop its own tool, after the tool itself has ended", async () => {
    const { signals, waited } = await interrupt(
      { hang: true, hum: { graceMs: 200 } },
      { graceMs: 8000, wait: ".tool" },
    );

    expect(signals).toEqual(["SIGINT"]);
    expect(await gone(Number(waited))).toBe(true);
  });

  it("kills a tool that doesn't stop when told to, then reaches Hum itself once", async () => {
    const since = Date.now();

    const { result, signals, before } = await interrupt({ hang: true, ignoreTerm: true });

    expect(result).toMatchObject({ outcome: "failed" });
    expect(Date.now() - since).toBeGreaterThanOrEqual(200);
    expect(signals).toEqual(["SIGINT"]);
    expect(process.listeners("SIGINT")).toEqual(before);
  });
});

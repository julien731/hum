import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type HookEnv, makeHookCommand } from "../../src/cli/hook.js";
import { DEFAULT_LIMITS } from "../../src/formats/config.js";
import { RunItemSchema } from "../../src/model/records.js";
import { readMark, writeCachedItem, writeMark } from "../../src/runs/cache.js";
import type { Variables } from "../../src/runs/session.js";
import { bufferIo } from "../helpers.js";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const SCRIPT = "/plugins/hum/scripts/hum.js";
const BUDGET =
  "Budget for SL-2: time 1h 12m of 6h (4h 48m left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 3 (3 left) | spending not measured";

interface Checkout {
  /** The project's folder. */
  cwd: string;
  /** Its git folder. */
  git: string;
  cache: string;
}

/** A checkout on a branch, in a project that uses Hum unless told otherwise. No git runs: the hook only reads HEAD. */
function checkout(branch: string, options: { hum?: boolean } = {}): Checkout {
  const cwd = mkdtempSync(join(tmpdir(), "hum-hook-"));
  folders.push(cwd);
  const git = join(cwd, ".git");
  mkdirSync(git);
  writeFileSync(join(git, "HEAD"), `ref: refs/heads/${branch}\n`);
  if (options.hum ?? true) mkdirSync(join(cwd, "hum"));
  return { cwd, git, cache: join(git, "hum") };
}

/** A run of SL-2 under way in the checkout, as the last `hum item` command left it. */
function running(at: Checkout, more: object = {}): void {
  writeCachedItem(at.cache, {
    run: "SL-2-20261201T090000Z",
    limits: DEFAULT_LIMITS,
    item: RunItemSchema.parse({ item: "SL-2", startedAt: "2026-12-01T09:00:00Z", ...more }),
  });
}

const atLimit = {
  outcome: "blocked",
  blockedReason: "It reached its limit of 3 review cycles.",
  reviewCycles: 3,
  blocks: [
    { from: "2026-12-01T10:00:00Z", reason: "It reached its limit of 3 review cycles.", limit: "review-cycles" },
  ],
};

interface Sent {
  args?: string[];
  variables?: Variables;
  now?: string;
  /** The folder the hook process starts in, when the event doesn't say. */
  startedIn?: string;
}

async function hook(at: Checkout, event: object | string, sent: Sent = {}) {
  const env: HookEnv = {
    input: async () => (typeof event === "string" ? event : JSON.stringify(event)),
    now: () => new Date(sent.now ?? "2026-12-01T10:12:00Z"),
    cwd: () => sent.startedIn ?? at.cwd,
    variables: () => sent.variables ?? {},
    script: () => SCRIPT,
    gitDir: (cwd) => (cwd.startsWith(at.cwd) ? at.git : undefined),
  };
  const io = bufferIo();
  const code = await makeHookCommand(env).run(sent.args ?? [], io);
  expect(code).toBe(0);
  expect(io.stderr).toBe("");
  return io.stdout === "" ? undefined : JSON.parse(io.stdout);
}

const CODEX = { variables: { PLUGIN_ROOT: "/plugins/hum", CLAUDE_PLUGIN_ROOT: "/plugins/hum" } };
const CLAUDE = { variables: { CLAUDE_PLUGIN_ROOT: "/plugins/hum" } };
const OPENCODE = { args: ["--opencode"] };

describe("hum hook", () => {
  describe("on an item's branch with a run under way", () => {
    it("shows the budget line when a Claude Code session starts, and marks the session", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      const event = {
        hook_event_name: "SessionStart",
        session_id: "s-1",
        cwd: at.cwd,
        transcript_path: "/t.jsonl",
        source: "startup",
      };

      expect(await hook(at, event, CLAUDE)).toEqual({
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: BUDGET },
      });
      // Claude Code names the model on a tool call only.
      expect(readMark(at.cache, "s-1")).toEqual({ tool: "claude-code" });
    });

    it("shows it at each turn", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      const event = { hook_event_name: "UserPromptSubmit", session_id: "s-1", cwd: at.cwd, prompt: "Go on." };

      expect(await hook(at, event, CLAUDE)).toEqual({
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: BUDGET },
      });
      expect(await hook(at, event, { ...CLAUDE, now: "2026-12-01T11:00:00Z" })).toMatchObject({
        hookSpecificOutput: { additionalContext: expect.stringContaining("time 2h of 6h (4h left)") },
      });
    });

    it("learns Claude Code's model from a tool call, lets the call through and keeps the model afterwards", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      const call = {
        hook_event_name: "PreToolUse",
        session_id: "s-1",
        cwd: at.cwd,
        model: "claude-opus-5-5",
        tool_name: "Bash",
        tool_input: { command: "npm test" },
        tool_use_id: "toolu_1",
      };

      expect(await hook(at, call, CLAUDE)).toBeUndefined();
      expect(readMark(at.cache, "s-1")).toEqual({ tool: "claude-code", model: "claude-opus-5-5" });
      await hook(at, { hook_event_name: "UserPromptSubmit", session_id: "s-1", cwd: at.cwd }, CLAUDE);
      expect(readMark(at.cache, "s-1")).toEqual({ tool: "claude-code", model: "claude-opus-5-5" });
    });

    it("answers Codex CLI the same, and marks the session with its model from the start", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      const event = { hook_event_name: "SessionStart", session_id: "0195-t", cwd: at.cwd, model: "gpt-5.5" };

      expect(await hook(at, event, CODEX)).toEqual({
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: BUDGET },
      });
      expect(readMark(at.cache, "0195-t")).toEqual({ tool: "codex", model: "gpt-5.5" });
    });

    it("answers OpenCode's entry file the same, and marks the session with its model", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      const event = {
        hook_event_name: "UserPromptSubmit",
        session_id: "ses_1",
        cwd: at.cwd,
        model: "openrouter/z-ai/glm-5.3-flash",
      };

      expect(await hook(at, event, OPENCODE)).toEqual({
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: BUDGET },
      });
      expect(readMark(at.cache, "ses_1")).toEqual({ tool: "opencode", model: "openrouter/z-ai/glm-5.3-flash" });
    });

    it("finds the checkout from a folder inside it, and from where it started when the event names no folder", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      mkdirSync(join(at.cwd, "src"));

      expect(await hook(at, { hook_event_name: "SessionStart", cwd: join(at.cwd, "src") })).toMatchObject({
        hookSpecificOutput: { additionalContext: BUDGET },
      });
      expect(await hook(at, { hook_event_name: "SessionStart" })).toMatchObject({
        hookSpecificOutput: { additionalContext: BUDGET },
      });
      expect(await hook(at, { hook_event_name: "SessionStart" }, { startedIn: "/somewhere/else" })).toBeUndefined();
    });
  });

  describe("at a limit", () => {
    const STOPPED =
      'SL-2 reached its limit of 3 review cycles and is blocked until a person answers. Only Hum\'s own commands run until then: `node "/plugins/hum/scripts/hum.js" item start SL-2` shows the answer once it is there.';
    const call = (at: Checkout, tool_name: string, command?: string) => ({
      hook_event_name: "PreToolUse",
      session_id: "s-1",
      cwd: at.cwd,
      tool_name,
      tool_input: command === undefined ? { file_path: "src/list.ts", content: "x" } : { command },
    });
    const refusal = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: STOPPED,
      },
    };

    it.each([
      ["Claude Code", CLAUDE, "Write"],
      ["Codex CLI", CODEX, "apply_patch"],
      ["OpenCode", OPENCODE, "Write"],
    ])("refuses a command and a file write in %s", async (_, sent, write) => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      expect(await hook(at, call(at, "Bash", "npm test"), sent)).toEqual(refusal);
      expect(await hook(at, call(at, write, write === "apply_patch" ? "*** Begin Patch" : undefined), sent)).toEqual(
        refusal,
      );
    });

    it("lets a command through that only calls hum", async () => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      expect(await hook(at, call(at, "Bash", "hum item start SL-2"), CLAUDE)).toBeUndefined();
      expect(await hook(at, call(at, "Bash", `node ${SCRIPT} budget`), CODEX)).toBeUndefined();
      expect(
        await hook(at, call(at, "Bash", 'hum item block SL-2 --reason "Half built; see the PR"'), OPENCODE),
      ).toBeUndefined();
    });

    it("refuses a command that calls hum and then something else", async () => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      expect(await hook(at, call(at, "Bash", "hum budget && npm test"), CLAUDE)).toEqual(refusal);
      expect(await hook(at, call(at, "Bash", "hum budget; git push"), CODEX)).toEqual(refusal);
      expect(await hook(at, call(at, "Bash", "hum budget | tee notes.md"), OPENCODE)).toEqual(refusal);
      expect(await hook(at, call(at, "Bash", "node /tmp/hum.js budget"), CLAUDE)).toEqual(refusal);
    });

    it("says so with the budget line at each turn", async () => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      const answer = await hook(at, { hook_event_name: "UserPromptSubmit", session_id: "s-1", cwd: at.cwd });
      expect(answer.hookSpecificOutput.additionalContext).toMatch(
        /^Budget for SL-2: .* \| review cycles 3 of 3 \(0 left\) .*\n/,
      );
      expect(answer.hookSpecificOutput.additionalContext.endsWith(STOPPED)).toBe(true);
    });

    it("refuses once the clock passes the time limit, with no command having run since", async () => {
      const at = checkout("hum/SL-2");
      running(at);
      expect(await hook(at, call(at, "Bash", "npm test"), { now: "2026-12-01T14:59:00Z" })).toBeUndefined();
      expect(await hook(at, call(at, "Bash", "npm test"), { now: "2026-12-01T15:00:00Z" })).toMatchObject({
        hookSpecificOutput: {
          permissionDecision: "deny",
          permissionDecisionReason: expect.stringContaining("SL-2 has reached its limit of 6h of run time."),
        },
      });
      expect(
        await hook(at, call(at, "Bash", 'hum item block SL-2 --reason "Out of time."'), {
          now: "2026-12-01T15:00:00Z",
        }),
      ).toBeUndefined();
    });
  });

  describe("anywhere else, does nothing and prints nothing:", () => {
    const events = (at: Checkout) => [
      { hook_event_name: "SessionStart", session_id: "s-1", cwd: at.cwd },
      { hook_event_name: "UserPromptSubmit", session_id: "s-1", cwd: at.cwd },
      {
        hook_event_name: "PreToolUse",
        session_id: "s-1",
        cwd: at.cwd,
        tool_name: "Bash",
        tool_input: { command: "npm test" },
      },
    ];

    it.each(["main", "feat/tick-items", "hum/SL-1", "hum/sl-2"])(
      "on the branch %s, while SL-2 runs on its own",
      async (branch) => {
        const at = checkout(branch);
        running(at, atLimit);
        for (const event of events(at)) expect(await hook(at, event)).toBeUndefined();
      },
    );

    it("on an item's branch with no run", async () => {
      const at = checkout("hum/SL-2");
      for (const event of events(at)) expect(await hook(at, event)).toBeUndefined();
    });

    it("on an item's branch whose run is over", async () => {
      const at = checkout("hum/SL-2");
      running(at, { outcome: "built", endedAt: "2026-12-01T10:00:00Z" });
      for (const event of events(at)) expect(await hook(at, event, { now: "2026-12-02T10:00:00Z" })).toBeUndefined();
    });

    it("on a detached HEAD", async () => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      writeFileSync(join(at.git, "HEAD"), "4b825dc642cb6eb9a060e54bf8d69288fbee4904\n");
      for (const event of events(at)) expect(await hook(at, event)).toBeUndefined();
    });

    it("outside a repository", async () => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      for (const event of events(at)) expect(await hook(at, { ...event, cwd: "/somewhere/else" })).toBeUndefined();
    });

    it("in a project that doesn't use Hum, where it leaves no file either", async () => {
      const at = checkout("hum/SL-2", { hum: false });
      for (const event of events(at)) expect(await hook(at, event)).toBeUndefined();
      expect(readdirSync(at.git)).toEqual(["HEAD"]);
    });

    it.each([
      ["nothing on standard input", ""],
      ["text that isn't JSON", "not json"],
      ["an event it doesn't answer", '{"hook_event_name":"Stop","session_id":"s-1"}'],
    ])("given %s", async (_, input) => {
      const at = checkout("hum/SL-2");
      running(at, atLimit);
      expect(await hook(at, input)).toBeUndefined();
      expect(existsSync(join(at.cache, "sessions"))).toBe(false);
    });
  });

  it("marks the session in a Hum project even off an item's branch, so a `hum item` command there knows the model", async () => {
    const at = checkout("main");
    await hook(at, { hook_event_name: "SessionStart", session_id: "0195-t", cwd: at.cwd, model: "gpt-5.5" }, CODEX);
    expect(readMark(at.cache, "0195-t")).toEqual({ tool: "codex", model: "gpt-5.5" });
  });

  it("removes the marks of old sessions when a session starts, and only then", async () => {
    const at = checkout("main");
    const session = (hook_event_name: string) => ({ hook_event_name, session_id: "s-2", cwd: at.cwd });
    writeMark(at.cache, "s-1", { tool: "codex" });
    const old = new Date("2026-10-01T00:00:00Z");
    utimesSync(join(at.cache, "sessions", "s-1.json"), old, old);

    await hook(at, session("UserPromptSubmit"));
    expect(readMark(at.cache, "s-1")).toEqual({ tool: "codex" });
    await hook(at, session("SessionStart"));
    expect(readMark(at.cache, "s-1")).toBeUndefined();
    expect(readMark(at.cache, "s-2")).toEqual({ tool: "claude-code" });
  });

  it("marks a session in a folder without hum/, once the checkout has a cache", async () => {
    const at = checkout("hum/SL-2", { hum: false });
    running(at);
    await hook(at, { hook_event_name: "SessionStart", session_id: "s-1", cwd: at.cwd });
    expect(readMark(at.cache, "s-1")).toEqual({ tool: "claude-code" });
  });

  it("leaves no mark for an event that names no session", async () => {
    const at = checkout("hum/SL-2");
    running(at);
    expect(await hook(at, { hook_event_name: "SessionStart", cwd: at.cwd })).toBeDefined();
    expect(existsSync(join(at.cache, "sessions"))).toBe(false);
  });

  it("never fails the session it runs in, whatever goes wrong", async () => {
    const io = bufferIo();
    const broken: HookEnv = {
      input: async () => {
        throw new Error("standard input closed");
      },
      now: () => new Date(),
      cwd: () => "/",
      variables: () => ({}),
      script: () => {
        throw new Error("no script");
      },
      gitDir: () => {
        throw new Error("git isn't installed");
      },
    };
    expect(await makeHookCommand(broken).run([], io)).toBe(0);
    expect(
      await makeHookCommand({ ...broken, input: async () => '{"hook_event_name":"SessionStart"}' }).run([], io),
    ).toBe(0);
    expect(io).toMatchObject({ stdout: "", stderr: "" });
  });

  it("still answers where it can't leave its mark", async () => {
    const at = checkout("hum/SL-2");
    running(at);
    // A file where the marks' folder would go.
    writeFileSync(join(at.cache, "sessions"), "");
    expect(await hook(at, { hook_event_name: "SessionStart", session_id: "s-1", cwd: at.cwd })).toEqual({
      hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: BUDGET },
    });
  });

  it("answers a cache it can't read with nothing", async () => {
    const at = checkout("hum/SL-2");
    mkdirSync(join(at.cache, "items"), { recursive: true });
    writeFileSync(join(at.cache, "items", "SL-2.json"), "{ not json");
    expect(await hook(at, { hook_event_name: "SessionStart", session_id: "s-1", cwd: at.cwd })).toBeUndefined();
  });
});

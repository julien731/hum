import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/formats/config.js";
import { type RunItem, RunItemSchema } from "../../src/model/records.js";
import type { CachedItem } from "../../src/runs/cache.js";
import { type HookEvent, hookAnswer, onlyCallsHum, readHookEvent } from "../../src/runs/hook.js";

const SCRIPT = "/plugins/hum/scripts/hum.js";
const CWD = "/work/recipe-box";
const at = (time: string) => new Date(`2026-12-01T${time}:00Z`);

const item = (more: object = {}): RunItem =>
  RunItemSchema.parse({ item: "SL-2", startedAt: "2026-12-01T09:00:00Z", ...more });
const cached = (more: object = {}): CachedItem => ({
  run: "SL-2-20261201T090000Z",
  limits: DEFAULT_LIMITS,
  item: item(more),
});
const limitBlock = {
  from: "2026-12-01T10:00:00Z",
  reason: "It reached its limit of 3 review cycles.",
  limit: "review-cycles",
};
const atLimit = () =>
  cached({ outcome: "blocked", blockedReason: limitBlock.reason, reviewCycles: 3, blocks: [limitBlock] });

const answer = (event: HookEvent, copy: CachedItem | undefined, now = at("10:12")) =>
  hookAnswer(event, { now, cached: copy, script: SCRIPT, cwd: CWD });
const call = (tool_name: string, command?: string): HookEvent => ({
  hook_event_name: "PreToolUse",
  tool_name,
  tool_input: command === undefined ? {} : { command },
});
const refused = (reason: string) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
});

const BUDGET =
  "Budget for SL-2: time 1h 12m of 6h (4h 48m left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 3 (3 left) | spending not measured";

describe("what an agent tool sends a hook", () => {
  it("is read from Claude Code's and Codex CLI's JSON, extra fields and all", () => {
    const sent = {
      hook_event_name: "PreToolUse",
      session_id: "0195-aa",
      cwd: CWD,
      transcript_path: "/tmp/t.jsonl",
      model: "gpt-5.5",
      turn_id: "t1",
      tool_name: "Bash",
      tool_use_id: "call_1",
      tool_input: { command: "npm test", description: "Run the tests" },
    };
    expect(readHookEvent(JSON.stringify(sent))).toEqual({
      hook_event_name: "PreToolUse",
      session_id: "0195-aa",
      cwd: CWD,
      model: "gpt-5.5",
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    });
  });

  it("is read when a file write has no command", () => {
    const sent = { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "a.ts", content: "x" } };
    expect(readHookEvent(JSON.stringify(sent))).toEqual({
      hook_event_name: "PreToolUse",
      tool_name: "Write",
      tool_input: {},
    });
  });

  it.each([
    ["nothing", ""],
    ["text that isn't JSON", "hello"],
    ["an event Hum doesn't answer", '{"hook_event_name":"Stop"}'],
    ["no event", '{"session_id":"s"}'],
    ["a list", "[]"],
  ])("is nothing for %s", (_, text) => {
    expect(readHookEvent(text)).toBeUndefined();
  });
});

describe("a command that only calls hum", () => {
  it.each([
    "hum budget",
    "hum item start SL-2",
    "  hum   item start SL-2  ",
    'hum item block SL-2 --reason "No design; ask Olive" --question "Which one?"',
    "hum item block SL-2 --reason 'It costs $(a lot) & more | less'",
    'hum item block SL-2 --reason "Say \\"when\\""',
    'hum report problem --title "A > B" --description "x"',
    `node ${SCRIPT} budget`,
    `node "${SCRIPT}" item start SL-2`,
    "node /plugins/hum/scripts/../scripts/hum.js budget",
  ])("is %s", (command) => {
    expect(onlyCallsHum(command, SCRIPT, CWD)).toBe(true);
  });

  // How a shell joins quoted and escaped parts into one word.
  it.each([
    "'hum' budget",
    '"hum" budget',
    "h\"u\"'m' budget",
    "h\\um budget",
    "hum\tbudget",
    'hum item block SL-2 --reason ""',
    "hum item block SL-2 --reason It\\'s\\ late\\;\\ stop",
    'hum item block SL-2 --reason "Costs \\$(a lot), not \\`free\\`"',
    "hum item block SL-2 --reason \\`x\\` $HOME $",
    "hum budget \\",
    'node "/plugins/hum"/scripts/hum.js budget',
  ])("is %j, once its words are put together", (command) => {
    expect(onlyCallsHum(command, SCRIPT, CWD)).toBe(true);
  });

  it("is node on the script by a path from the session's folder", () => {
    expect(onlyCallsHum("node plugin/scripts/hum.js budget", "/work/recipe-box/plugin/scripts/hum.js", CWD)).toBe(true);
    expect(onlyCallsHum("node ./plugin/scripts/hum.js budget", "/work/recipe-box/plugin/scripts/hum.js", CWD)).toBe(
      true,
    );
  });

  it.each([
    ["goes on to something else", "hum budget && rm -rf src"],
    ["goes on after a semicolon", "hum budget; npm test"],
    ["goes on on another line", "hum budget\nnpm test"],
    ["runs in the background and goes on", "hum budget & npm test"],
    ["pipes into something else", "hum budget | sh"],
    ["falls back to something else", "hum budget || npm test"],
    ["writes a file", "hum budget > src/index.ts"],
    ["reads from a file", "hum item block SL-2 --reason x < /etc/passwd"],
    ["runs a command in its arguments", "hum item block SL-2 --reason $(npm test)"],
    ["runs a command inside double quotes", 'hum item block SL-2 --reason "$(npm test)"'],
    ["runs a command in backquotes", "hum item block SL-2 --reason `npm test`"],
    ["runs a command in backquotes inside double quotes", 'hum item block SL-2 --reason "`npm test`"'],
    ["runs in a subshell", "(hum budget)"],
    ["comes after something else", "npm test && hum budget"],
    ["sets a variable first", "PATH=/tmp/evil hum budget"],
    ["is another program", "npm test"],
    ["is a program whose name starts with hum", "humble budget"],
    ["is hum by a path", "./hum budget"],
    ["is another hum by a path", "/tmp/hum budget"],
    ["is node on another script", "node /tmp/hum.js budget"],
    ["is node on a script named alike", "node scripts/hum.js budget"],
    ["is node with an option before the script", `node --require /tmp/evil.js ${SCRIPT} budget`],
    ["is node with code to run", `node -e "require('fs').rmSync('src')" ${SCRIPT}`],
    ["is node alone", "node"],
    ["wraps hum in another program", "env hum budget"],
    ["wraps hum in a shell", 'sh -c "hum budget"'],
    ["never closes a quote", 'hum item block SL-2 --reason "unfinished'],
    ["never closes a single quote", "hum item block SL-2 --reason 'unfinished"],
    ["ends on a backslash inside a quote", 'hum item block SL-2 --reason "x\\'],
    ["goes on after a single quote that a backslash doesn't escape", "hum 'a\\' ; npm test"],
    ["starts with an empty word", '"" hum budget'],
    ["names a program with a space in it", "hum\\ budget"],
    ["goes on after a carriage return", "hum budget\rnpm test"],
    ["is empty", ""],
    ["is blank", "   "],
  ])("isn't one that %s", (_, command) => {
    expect(onlyCallsHum(command, SCRIPT, CWD)).toBe(false);
  });
});

describe("what a hook answers", () => {
  const events: HookEvent[] = [
    { hook_event_name: "SessionStart" },
    { hook_event_name: "UserPromptSubmit" },
    call("Bash", "npm test"),
    call("Write"),
  ];

  it("is nothing off an item's branch, or with no run", () => {
    for (const event of events) expect(answer(event, undefined)).toBeUndefined();
  });

  it.each(["built", "failed", "skipped"])("is nothing once the item is %s", (outcome) => {
    for (const event of events) expect(answer(event, cached({ outcome }))).toBeUndefined();
  });

  it("is nothing once the item ended, even long past its time", () => {
    const ended = cached({ endedAt: "2026-12-01T09:30:00Z" });
    for (const event of events) expect(answer(event, ended, at("23:00"))).toBeUndefined();
  });

  it.each(["SessionStart", "UserPromptSubmit"] as const)("shows the budget line on %s", (hook_event_name) => {
    expect(answer({ hook_event_name }, cached())).toEqual({
      hookSpecificOutput: { hookEventName: hook_event_name, additionalContext: BUDGET },
    });
  });

  it("works the time out from the clock, not from when the copy was written", () => {
    const later = answer({ hook_event_name: "UserPromptSubmit" }, cached(), at("11:30")) as {
      hookSpecificOutput: { additionalContext: string };
    };
    expect(later.hookSpecificOutput.additionalContext).toContain("time 2h 30m of 6h (3h 30m left)");
  });

  it("lets every tool call through below the limits", () => {
    expect(answer(call("Bash", "npm test"), cached())).toBeUndefined();
    expect(answer(call("Write"), cached())).toBeUndefined();
    expect(answer(call("apply_patch", "*** Begin Patch"), cached())).toBeUndefined();
  });

  it("lets every tool call through while the item waits on a plain question", () => {
    const asked = cached({
      outcome: "blocked",
      blockedReason: "No design for ticked items.",
      blocks: [{ from: "2026-12-01T10:00:00Z", reason: "No design for ticked items." }],
    });
    expect(answer(call("Bash", "git status"), asked)).toBeUndefined();
    expect(answer({ hook_event_name: "UserPromptSubmit" }, asked)).toEqual({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "Budget for SL-2: time 1h of 6h (5h left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 3 (3 left) | spending not measured",
      },
    });
  });

  describe("at a limit the item was blocked on", () => {
    const STOPPED =
      'SL-2 reached its limit of 3 review cycles and is blocked until a person answers. Only Hum\'s own commands run until then: `node "/plugins/hum/scripts/hum.js" item start SL-2` shows the answer once it is there.';

    it("refuses a command, a file write and a patch", () => {
      expect(answer(call("Bash", "npm test"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("Write"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("Edit"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("apply_patch", "*** Begin Patch"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("Bash"), atLimit())).toEqual(refused(STOPPED));
    });

    it("lets a command through that only calls hum", () => {
      expect(answer(call("Bash", "hum item start SL-2"), atLimit())).toBeUndefined();
      expect(answer(call("Bash", `node ${SCRIPT} budget`), atLimit())).toBeUndefined();
    });

    it("names a command that it lets through itself, wherever the CLI is installed", () => {
      for (const script of [SCRIPT, "/Users/olive/My Plugins/hum/scripts/hum.js"]) {
        const at = (event: HookEvent) =>
          hookAnswer(event, { now: new Date("2026-12-01T10:12:00Z"), cached: atLimit(), script, cwd: CWD });
        const said = JSON.stringify(at(call("Bash", "npm test")));
        const named = /`(node [^`]+ item start SL-2)`/.exec(
          JSON.parse(said).hookSpecificOutput.permissionDecisionReason,
        )?.[1];
        expect(named).toBe(`node "${script}" item start SL-2`);
        expect(at(call("Bash", named ?? ""))).toBeUndefined();
      }
    });

    it("refuses a command that calls hum and then something else", () => {
      expect(answer(call("Bash", "hum budget && git push"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("Bash", "hum budget; npm test"), atLimit())).toEqual(refused(STOPPED));
    });

    it("refuses a hum command that didn't come through the shell", () => {
      expect(answer(call("apply_patch", "hum budget"), atLimit())).toEqual(refused(STOPPED));
      expect(answer(call("Write", "hum budget"), atLimit())).toEqual(refused(STOPPED));
    });

    it("says so with the budget line", () => {
      expect(answer({ hook_event_name: "UserPromptSubmit" }, atLimit())).toEqual({
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: `Budget for SL-2: time 1h of 6h (5h left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 3 of 3 (0 left) | spending not measured\n${STOPPED}`,
        },
      });
    });

    it("lets work go on once the block is lifted, with the limit granted again", () => {
      const lifted = cached({ reviewCycles: 3, blocks: [{ ...limitBlock, to: "2026-12-01T10:05:00Z" }] });
      expect(answer(call("Bash", "npm test"), lifted)).toBeUndefined();
      expect(answer({ hook_event_name: "SessionStart" }, lifted)).toMatchObject({
        hookSpecificOutput: {
          additionalContext: expect.stringMatching(/review cycles 3 of 6 \(3 left\) \| spending not measured$/),
        },
      });
    });
  });

  describe("once the time runs out, with no command having noticed", () => {
    const STOPPED =
      'SL-2 has reached its limit of 6h of run time. Only Hum\'s own commands run from here: `node "/plugins/hum/scripts/hum.js" item block SL-2 --reason "<where the work stands>"` records where it stopped and asks a person.';

    it("refuses tool calls from that minute on", () => {
      expect(answer(call("Bash", "npm test"), cached(), at("14:59"))).toBeUndefined();
      expect(answer(call("Bash", "npm test"), cached(), at("15:00"))).toEqual(refused(STOPPED));
      expect(answer(call("Write"), cached(), at("15:00"))).toEqual(refused(STOPPED));
    });

    it("still lets hum through, so the agent can stop cleanly", () => {
      const command = 'hum item block SL-2 --reason "Out of time: the list screen is half built."';
      expect(answer(call("Bash", command), cached(), at("15:00"))).toBeUndefined();
    });

    it("doesn't count the time spent blocked", () => {
      const waited = cached({
        blocks: [{ from: "2026-12-01T10:00:00Z", to: "2026-12-01T13:00:00Z", reason: "A question." }],
      });
      expect(answer(call("Bash", "npm test"), waited, at("17:59"))).toBeUndefined();
      expect(answer(call("Bash", "npm test"), waited, at("18:00"))).toEqual(refused(STOPPED));
    });

    it("says so with the budget line", () => {
      expect(answer({ hook_event_name: "UserPromptSubmit" }, cached(), at("15:30"))).toMatchObject({
        hookSpecificOutput: {
          additionalContext: expect.stringMatching(
            /^Budget for SL-2: time 6h 30m of 6h \(0m left\) .*\n.*has reached its limit of 6h of run time/,
          ),
        },
      });
    });
  });

  it("refuses tool calls once the reported spending reaches the project's limit", () => {
    const step = { step: "build", role: "strong-reasoning", startedAt: "2026-12-01T09:00:00Z" };
    const spent = (costUsd: number): CachedItem => ({
      ...cached({ steps: [{ ...step, costUsd }] }),
      limits: { ...DEFAULT_LIMITS, spendUsd: 5 },
    });
    expect(answer(call("Bash", "npm test"), spent(4.99))).toBeUndefined();
    expect(answer(call("Bash", "npm test"), spent(5))).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: "deny",
        permissionDecisionReason: expect.stringContaining("has reached its limit of $5.00 of spending"),
      },
    });
    expect(answer(call("Bash", "hum budget"), spent(5))).toBeUndefined();
  });
});

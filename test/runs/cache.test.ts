import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/formats/config.js";
import { RunItemSchema } from "../../src/model/records.js";
import {
  branchOf,
  dropCachedItem,
  itemOfBranch,
  pruneMarks,
  readCachedItem,
  readMark,
  writeCachedItem,
  writeMark,
} from "../../src/runs/cache.js";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A cache folder that doesn't exist yet, as in a clone where Hum never ran. */
function cache(): string {
  const folder = mkdtempSync(join(tmpdir(), "hum-cache-"));
  folders.push(folder);
  return join(folder, "hum");
}

const item = RunItemSchema.parse({ item: "SL-2", startedAt: "2026-12-01T09:41:00Z", localFixRounds: 1 });

describe("an item's branch", () => {
  it("is hum/<item ID>", () => {
    expect(branchOf("SL-2")).toBe("hum/SL-2");
    expect(itemOfBranch("hum/SL-2")).toBe("SL-2");
    expect(itemOfBranch("hum/M2-14")).toBe("M2-14");
  });

  it.each([
    undefined,
    "main",
    "feat/sl-2-tick-items",
    "hum/sl-2",
    "hum/SL-2/retry",
    "hum/SL-2-fix",
    "wip/hum/SL-2",
    "hum/",
  ])("is no item's when the branch is %s", (branch) => {
    expect(itemOfBranch(branch)).toBeUndefined();
  });
});

describe("the copy of an item's run", () => {
  it("reads back what was written, with or without a spending limit", () => {
    const dir = cache();
    writeCachedItem(dir, { run: "SL-2-20261201T094100Z", limits: DEFAULT_LIMITS, item });
    expect(readCachedItem(dir, "SL-2")).toEqual({ run: "SL-2-20261201T094100Z", limits: DEFAULT_LIMITS, item });

    const limits = { ...DEFAULT_LIMITS, spendUsd: 20 };
    writeCachedItem(dir, { run: "SL-2-20261201T094100Z", limits, item });
    expect(readCachedItem(dir, "SL-2")?.limits).toEqual(limits);
    expect(readdirSync(join(dir, "items"))).toEqual(["SL-2.json"]);
  });

  it("is nothing where there is none", () => {
    expect(readCachedItem(cache(), "SL-2")).toBeUndefined();
  });

  it.each([
    ["isn't JSON", "{"],
    ["holds something else", '{"run":"r","limits":{},"item":{"item":"SL-2"}}'],
    [
      "holds a record this version can't read",
      '{"run":"r","limits":{"localFixRounds":2,"ciFixRounds":2,"reviewCycles":3,"hours":6},"item":{"item":"SL-2","surprise":true}}',
    ],
  ])("is nothing when the file %s", (_, text) => {
    const dir = cache();
    mkdirSync(join(dir, "items"), { recursive: true });
    writeFileSync(join(dir, "items", "SL-2.json"), text);
    expect(readCachedItem(dir, "SL-2")).toBeUndefined();
  });

  it("can be dropped, there or not", () => {
    const dir = cache();
    dropCachedItem(dir, "SL-2");
    writeCachedItem(dir, { run: "r", limits: DEFAULT_LIMITS, item });
    dropCachedItem(dir, "SL-2");
    expect(readCachedItem(dir, "SL-2")).toBeUndefined();
  });
});

describe("a session's mark", () => {
  it("holds the tool and the model the hook was told", () => {
    const dir = cache();
    expect(readMark(dir, "s-1")).toBeUndefined();
    writeMark(dir, "s-1", { tool: "codex", model: "gpt-5.5" });
    expect(readMark(dir, "s-1")).toEqual({ tool: "codex", model: "gpt-5.5" });
    expect(readMark(dir, "s-2")).toBeUndefined();
  });

  it("keeps the model an earlier hook run learned", () => {
    const dir = cache();
    writeMark(dir, "s-1", { tool: "claude-code" });
    expect(readMark(dir, "s-1")).toEqual({ tool: "claude-code" });
    writeMark(dir, "s-1", { tool: "claude-code", model: "claude-opus-5-5" });
    writeMark(dir, "s-1", { tool: "claude-code" });
    expect(readMark(dir, "s-1")).toEqual({ tool: "claude-code", model: "claude-opus-5-5" });
    writeMark(dir, "s-1", { tool: "claude-code", model: "claude-haiku-5" });
    expect(readMark(dir, "s-1")?.model).toBe("claude-haiku-5");
  });

  it("isn't written again when nothing changed", () => {
    const dir = cache();
    writeMark(dir, "s-1", { tool: "codex", model: "gpt-5.5" });
    const file = join(dir, "sessions", "s-1.json");
    const old = new Date("2026-01-01T00:00:00Z");
    utimesSync(file, old, old);
    writeMark(dir, "s-1", { tool: "codex", model: "gpt-5.5" });
    writeMark(dir, "s-1", { tool: "codex" });
    expect(readFileSync(file, "utf8")).toBe('{\n  "tool": "codex",\n  "model": "gpt-5.5"\n}\n');
    expect(pruneAndCount(dir, new Date("2026-03-01T00:00:00Z"))).toBe(0);
  });

  it("never leaves the cache folder, whatever the session is called", () => {
    const dir = cache();
    writeMark(dir, "../../escape", { tool: "opencode" });
    writeMark(dir, "a/b\\c", { tool: "opencode" });
    expect(readdirSync(join(dir, "sessions")).sort()).toEqual([".._.._escape.json", "a_b_c.json"]);
    expect(readMark(dir, "../../escape")).toEqual({ tool: "opencode" });
    expect(existsSync(join(dir, "..", "escape.json"))).toBe(false);
  });

  it("is forgotten a month after its session last ran a hook", () => {
    const dir = cache();
    pruneMarks(dir, new Date());
    writeMark(dir, "old", { tool: "codex" });
    writeMark(dir, "recent", { tool: "codex" });
    const now = new Date("2026-12-31T00:00:00Z");
    utimesSync(join(dir, "sessions", "old.json"), new Date("2026-11-30T00:00:00Z"), new Date("2026-11-30T00:00:00Z"));
    utimesSync(
      join(dir, "sessions", "recent.json"),
      new Date("2026-12-02T00:00:00Z"),
      new Date("2026-12-02T00:00:00Z"),
    );
    pruneMarks(dir, now);
    expect(readdirSync(join(dir, "sessions"))).toEqual(["recent.json"]);
  });
});

function pruneAndCount(dir: string, now: Date): number {
  pruneMarks(dir, now);
  return readdirSync(join(dir, "sessions")).length;
}

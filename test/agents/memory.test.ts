import { describe, expect, it } from "vitest";
import type { LaunchRequest } from "../../src/agents/launcher.js";
import { MemoryLauncher } from "../../src/agents/memory.js";

const request = (more: Partial<LaunchRequest> = {}): LaunchRequest => ({
  tool: "codex",
  model: "gpt-6-luna",
  cwd: "/project",
  prompt: "Review this.",
  write: false,
  timeoutMs: 60_000,
  ...more,
});

describe("the launcher held in memory", () => {
  it("gives each run the next answer, and keeps what was asked", async () => {
    const launcher = new MemoryLauncher().answer("First.", {
      outcome: "timed-out",
      durationMs: 1_200_000,
    });

    expect(await launcher.run(request())).toEqual({ outcome: "completed", text: "First.", durationMs: 60_000 });
    expect(await launcher.run(request({ tool: "opencode" }))).toEqual({ outcome: "timed-out", durationMs: 1_200_000 });
    expect(launcher.requests.map((asked) => asked.tool)).toEqual(["codex", "opencode"]);
  });

  it("lets an answer read the request, at once or later", async () => {
    const launcher = new MemoryLauncher().answer(
      (asked) => `Asked of ${asked.model}.`,
      async (asked) => ({ outcome: "failed", error: `No ${asked.tool} here.`, durationMs: 5 }),
    );

    expect(await launcher.run(request())).toMatchObject({ outcome: "completed", text: "Asked of gpt-6-luna." });
    expect(await launcher.run(request())).toEqual({ outcome: "failed", error: "No codex here.", durationMs: 5 });
  });

  it("fails a run nobody prepared an answer for", async () => {
    expect(await new MemoryLauncher().run(request())).toMatchObject({ outcome: "failed" });
  });

  it("has the three tools until told otherwise", () => {
    const launcher = new MemoryLauncher();
    expect(launcher.installed("claude-code")).toBe(true);

    launcher.tools = ["opencode"];

    expect(launcher.installed("claude-code")).toBe(false);
    expect(launcher.installed("opencode")).toBe(true);
  });
});

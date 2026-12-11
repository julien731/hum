import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { AGENT_TOOLS, resolveRole } from "../../src/model/roles.js";
import { repoRoot } from "../helpers.js";

const config = parseConfig(readFileSync(join(repoRoot, "test/fixtures/valid/hum/config.yaml"), "utf8"), "config.yaml");
const roles = config.value?.roles ?? {};

describe("resolveRole", () => {
  it.each([
    ["claude-code", "opus"],
    ["codex", "gpt-5.5"],
    ["opencode", "anthropic/claude-opus-5-5"],
  ])("resolves strong-reasoning in %s", (tool, model) => {
    expect(resolveRole(roles, "strong-reasoning", tool)).toEqual({ ok: true, model });
  });

  it("covers every tool", () => {
    expect(AGENT_TOOLS).toEqual(["claude-code", "codex", "opencode"]);
  });

  it("says how to fix a missing mapping", () => {
    expect(resolveRole(roles, "fast-cheap", "opencode")).toEqual({
      ok: false,
      error: 'No model for role "fast-cheap" in opencode. Add `roles.fast-cheap.opencode` to hum/config.yaml.',
    });
    expect(resolveRole({}, "different-family", "codex").ok).toBe(false);
  });

  it("refuses an unknown role or tool", () => {
    expect(resolveRole(roles, "smart", "codex")).toEqual({
      ok: false,
      error: 'Unknown role "smart". Roles: strong-reasoning, fast-cheap, different-family.',
    });
    expect(resolveRole(roles, "fast-cheap", "vim")).toEqual({
      ok: false,
      error: 'Unknown agent tool "vim". Tools: claude-code, codex, opencode.',
    });
  });
});

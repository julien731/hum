import { describe, expect, it } from "vitest";
import { DEFAULT_REVIEWERS } from "../../src/formats/config.js";
import { AGENT_TOOLS, type AgentTool, type RoleMap } from "../../src/model/roles.js";
import { type Choice, chooseChecker, chooseReviewer, toolName } from "../../src/review/reviewer.js";

const roles: RoleMap = {
  "strong-reasoning": { "claude-code": "opus", codex: "gpt-5.5", opencode: "anthropic/claude-opus" },
  "different-family": { "claude-code": "sonnet", codex: "gpt-5.5-codex", opencode: "ollama/qwen3-coder:30b" },
};

const choice = (builder: AgentTool | undefined, installed: readonly AgentTool[], map: RoleMap = roles): Choice => ({
  builder,
  roles: map,
  installed: (tool) => installed.includes(tool),
});

const without = (role: "strong-reasoning" | "different-family", tool: AgentTool): RoleMap => {
  const { [tool]: _, ...rest } = roles[role] ?? {};
  return { ...roles, [role]: rest };
};

describe("who reviews an item", () => {
  it.each([
    ["claude-code", "codex", "gpt-5.5-codex"],
    ["codex", "claude-code", "sonnet"],
    ["opencode", "opencode", "ollama/qwen3-coder:30b"],
  ] as const)("is, for what %s built, %s on its different-family model", (builder, tool, model) => {
    expect(chooseReviewer(choice(builder, AGENT_TOOLS), DEFAULT_REVIEWERS)).toEqual({
      ok: true,
      tool,
      model,
      role: "different-family",
      independent: true,
    });
  });

  it.each([
    ["claude-code", "codex", "opus", "Codex CLI isn't installed on this machine"],
    ["codex", "claude-code", "gpt-5.5", "Claude Code isn't installed on this machine"],
  ] as const)(
    "is the builder's own tool on its strong model when what %s built can't go to %s, which isn't installed",
    (builder, missing, model, because) => {
      const installed = AGENT_TOOLS.filter((tool) => tool !== missing);

      expect(chooseReviewer(choice(builder, installed), DEFAULT_REVIEWERS)).toEqual({
        ok: true,
        tool: builder,
        model,
        role: "strong-reasoning",
        independent: false,
        because,
      });
    },
  );

  it("is another tool on its strong model when OpenCode built the item and isn't on this machine", () => {
    expect(chooseReviewer(choice("opencode", ["codex"]), DEFAULT_REVIEWERS)).toEqual({
      ok: true,
      tool: "codex",
      model: "gpt-5.5",
      role: "strong-reasoning",
      independent: false,
      because: "OpenCode isn't installed on this machine",
    });
  });

  it.each([
    ["claude-code", "codex", "opus", "Codex CLI", "roles.different-family.codex"],
    ["codex", "claude-code", "gpt-5.5", "Claude Code", "roles.different-family.claude-code"],
    ["opencode", "opencode", "anthropic/claude-opus", "OpenCode", "roles.different-family.opencode"],
  ] as const)(
    "isn't independent when what %s built goes to %s, which has no different-family model",
    (builder, wanted, model, name, key) => {
      const chosen = chooseReviewer(
        choice(builder, AGENT_TOOLS, without("different-family", wanted)),
        DEFAULT_REVIEWERS,
      );

      expect(chosen).toEqual({
        ok: true,
        tool: builder,
        model,
        role: "strong-reasoning",
        independent: false,
        because: `hum/config.yaml has no model for the \`different-family\` role in ${name} (\`${key}\`)`,
      });
    },
  );

  it("isn't independent when the project has no different-family role at all", () => {
    const chosen = chooseReviewer(
      choice("claude-code", AGENT_TOOLS, { "strong-reasoning": roles["strong-reasoning"] ?? {} }),
      DEFAULT_REVIEWERS,
    );

    expect(chosen).toMatchObject({ ok: true, tool: "claude-code", model: "opus", independent: false });
  });

  it("isn't independent when no session said which tool built the item", () => {
    expect(chooseReviewer(choice(undefined, ["codex", "opencode"]), DEFAULT_REVIEWERS)).toEqual({
      ok: true,
      tool: "codex",
      model: "gpt-5.5",
      role: "strong-reasoning",
      independent: false,
      because: "no session reported which agent tool built the item",
    });
  });

  it("isn't independent when the project sends a tool's work back to that tool, unless it is OpenCode", () => {
    const own = { ...DEFAULT_REVIEWERS, "claude-code": "claude-code" } as const;

    expect(chooseReviewer(choice("claude-code", AGENT_TOOLS), own)).toEqual({
      ok: true,
      tool: "claude-code",
      model: "opus",
      role: "strong-reasoning",
      independent: false,
      because: "`review.reviewer` names Claude Code for what Claude Code built, and it runs one family of models",
    });
  });

  it("follows the project when it names another tool than Hum would", () => {
    const viaOpenCode = { ...DEFAULT_REVIEWERS, "claude-code": "opencode" } as const;

    expect(chooseReviewer(choice("claude-code", AGENT_TOOLS), viaOpenCode)).toMatchObject({
      tool: "opencode",
      model: "ollama/qwen3-coder:30b",
      independent: true,
    });
  });

  it("falls back on the next tool when the builder's has no strong model", () => {
    const chosen = chooseReviewer(
      choice("claude-code", ["claude-code", "opencode"], without("strong-reasoning", "claude-code")),
      DEFAULT_REVIEWERS,
    );

    expect(chosen).toMatchObject({ ok: true, tool: "opencode", model: "anthropic/claude-opus", independent: false });
  });

  it("can't be chosen when no installed tool has a strong model", () => {
    const message =
      "No agent tool on this machine can run the review: it takes one that is installed and has a model for the `strong-reasoning` role, under `roles` in hum/config.yaml.";

    expect(chooseReviewer(choice("claude-code", []), DEFAULT_REVIEWERS)).toEqual({ ok: false, message });
    expect(chooseReviewer(choice("claude-code", ["claude-code"], {}), DEFAULT_REVIEWERS)).toEqual({
      ok: false,
      message,
    });
    expect(chooseReviewer(choice(undefined, []), DEFAULT_REVIEWERS)).toEqual({ ok: false, message });
  });
});

describe("who runs an item's QA pass", () => {
  it("is the builder's tool on its strong model", () => {
    expect(chooseChecker(choice("codex", AGENT_TOOLS))).toEqual({
      ok: true,
      tool: "codex",
      model: "gpt-5.5",
      role: "strong-reasoning",
    });
  });

  it("is whichever tool this machine has when the builder's isn't here, or isn't known", () => {
    expect(chooseChecker(choice("codex", ["opencode"]))).toMatchObject({ tool: "opencode" });
    expect(chooseChecker(choice(undefined, AGENT_TOOLS))).toMatchObject({ tool: "claude-code", model: "opus" });
  });

  it("can't be chosen when no installed tool has a strong model", () => {
    expect(chooseChecker(choice("codex", []))).toEqual({
      ok: false,
      message:
        "No agent tool on this machine can run the QA pass: it takes one that is installed and has a model for the `strong-reasoning` role, under `roles` in hum/config.yaml.",
    });
  });
});

describe("an agent tool's name", () => {
  it("is written as its maker writes it", () => {
    expect(AGENT_TOOLS.map(toolName)).toEqual(["Claude Code", "Codex CLI", "OpenCode"]);
  });
});

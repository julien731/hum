// An item of the fixture project with its commit pushed and CI passed, and the answers an agent
// gives a review or a QA pass.

import type { AgentTool } from "../../src/model/roles.js";
import { writeMark } from "../../src/runs/cache.js";
import type { Variables } from "../../src/runs/session.js";
import { rewrite } from "../cli/checkout.js";
import { type Clone, type Rig, type RigOptions, rig, written } from "./rig.js";

export const CRITERIA = ["AC-1", "AC-2"];
export const EVIDENCE = written(CRITERIA);
export const PULL = 5;
export const short = (commit: string) => commit.slice(0, 9);

/**
 * The settings every test here starts from, whatever the fixture says: each tool has a model for
 * both roles, and the review and the QA pass run on their defaults.
 */
export const SETTINGS = `roles:
  strong-reasoning:
    claude-code: opus
    codex: gpt-5.5
    opencode: anthropic/claude-opus-5-5
  different-family:
    claude-code: sonnet
    codex: gpt-5.5
    opencode: openai/gpt-5.5
review:
  sensitive_paths: ["src/auth/", "src/payments/", "db/migrations/"]
`;

const without = (config: string, name: string) => config.replace(new RegExp(`^${name}:.*\\n(?:[ \\t].*\\n)*`, "m"), "");

/** Replaces a top-level section of hum/config.yaml, or adds it. */
export function setSection(cwd: string, name: string, text: string): void {
  rewrite(cwd, "hum/config.yaml", (config) => `${without(config, name).trimEnd()}\n${text.trimEnd()}\n`);
}

const SESSIONS: Record<AgentTool, { variables: Variables; model: string }> = {
  "claude-code": { variables: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "ses_1" }, model: "opus" },
  codex: { variables: { CODEX_THREAD_ID: "ses_1" }, model: "gpt-5.5" },
  opencode: { variables: { OPENCODE_SESSION_ID: "ses_1" }, model: "anthropic/claude-opus-5-5" },
};

export interface PushedOptions extends RigOptions {
  /** The tool the builder's session runs in. `none` is a person's own terminal. Default Claude Code. */
  builder?: AgentTool | "none";
  /** The files of the item's one commit. */
  files?: Record<string, string | undefined>;
  evidence?: string;
}

/** Checks the commit the clone is on, lets CI pass on it and pushes it. */
export async function deliver(r: Rig, clone: Clone, evidence?: string): Promise<string> {
  const commit = clone.head() as string;
  const checked = await clone.check("SL-1", evidence);
  if (!checked.ok) throw new Error(checked.out + checked.err);
  r.github.report(commit, [{ name: "test" }]);
  const pushed = await clone.push("SL-1", evidence === undefined ? {} : { evidence });
  if (!pushed.ok) throw new Error(pushed.out + pushed.err);
  return commit;
}

/** A fix on a new commit, checked and pushed, with CI passing on it. */
export async function fix(r: Rig, clone: Clone, n: number): Promise<string> {
  clone.commit({ "src/lists/list.ts": `export const add = () => ${n};\n` });
  return deliver(r, clone);
}

/** SL-1 with one commit on its draft pull request, where CI passed. */
export async function pushed(options: PushedOptions = {}) {
  const { builder = "claude-code", files = { "src/lists/list.ts": "export const add = () => 0;\n" } } = options;
  const r = await rig({
    ...options,
    prepare(cwd) {
      rewrite(cwd, "hum/config.yaml", (config) => {
        const rest = ["roles", "review", "qa"].reduce(without, config);
        return `${rest.trimEnd()}\n${SETTINGS}`;
      });
      options.prepare?.(cwd);
    },
  });
  const session = builder === "none" ? undefined : SESSIONS[builder];
  const clone = r.clone(session === undefined ? {} : { variables: session.variables });
  if (builder !== "none" && session !== undefined) {
    writeMark(clone.cache, "ses_1", { tool: builder, model: session.model });
  }
  await clone.start("SL-1");
  clone.commit(files);
  const commit = await deliver(r, clone, options.evidence ?? EVIDENCE);
  return { r, clone, commit };
}

export interface Answered {
  /** The verdict of a criterion, by its ID. One that isn't here passes. */
  verdicts?: Record<string, "passes" | "fails" | "cant-tell">;
  findings?: Array<{ file: string; line: number; severity: "major" | "minor"; why: string }>;
  explanations?: Array<{ id: string; accepted: boolean; reason: string }>;
}

/** What an agent answers, the way one does: some words, then the JSON. */
export function answer(given: Answered = {}): string {
  const verdicts = { "AC-1": "passes", "AC-2": "passes", ...given.verdicts };
  const body = {
    criteria: Object.entries(verdicts).map(([id, verdict]) => ({ id, verdict, evidence: `${id}: seen in list.ts.` })),
    explanations: given.explanations ?? [],
    findings: given.findings ?? [],
  };
  return `I read the change.\n\n\`\`\`json\n${JSON.stringify(body, null, 2)}\n\`\`\`\n`;
}

export const MAJOR = { file: "src/lists/list.ts", line: 1, severity: "major", why: "It adds nothing." } as const;
export const MINOR = { file: "src/lists/list.ts", line: 1, severity: "minor", why: "The name is vague." } as const;

/** The comments on the item's pull request, oldest first. */
export const comments = (r: Rig) => r.github.issue(PULL).thread.map(({ author, body }) => ({ author, body }));

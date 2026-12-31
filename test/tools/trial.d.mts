export interface Trial {
  name: string;
  key: string;
  item: string;
  feature: string;
  branch: string;
  otherFamily: boolean;
  independent: boolean;
  /** More of hum/config.yaml, written after the roles. */
  settings?: string;
}

export type Tool = "claude" | "codex" | "opencode";
export const SESSION_GRACE_MS: number;
export const TOOL_IDS: Record<Tool, "claude-code" | "codex" | "opencode">;
export const REVIEWERS: Record<Tool, Tool>;

export type Models = Record<"claude" | "codex" | "opencode", string>;

export interface HandedPull {
  body: string | null;
  draft: boolean;
  head: { sha: string };
}

export function readSandbox(root: string): { repository: string; token: string } | undefined;
export function readModels(root: string): Models;
export function trialRoles(models: Models, otherFamily: boolean): string;
export function reviewIn(
  comments: readonly { body?: string | null }[],
  item: string,
): { item: string; commit: string; result: string; independent: boolean } | undefined;
export function wrongInHandOver(
  trial: Pick<Trial, "item" | "independent">,
  pull: HandedPull,
  comments: readonly { body?: string | null }[],
  builders: readonly string[],
): string | undefined;
export function trialFiles(root: string): Record<string, string>;
export function namespaced(
  files: Record<string, string>,
  namespace: { key: string; feature: string; repository: string; roles?: string },
): Record<string, string>;
export function openSandbox(options: {
  root: string;
  repository: string;
  token: string;
  models: Models;
  run: string;
  script: string;
  temp(name: string): string;
}): Sandbox;

export interface Sandbox {
  env: Record<string, string | undefined>;
  scrub(text: string): string;
  publish(trials: readonly Trial[]): Promise<void>;
  checkout(trial: Trial, name: string): string;
  pushed(trial: Trial): Promise<boolean>;
  wrongWith(trial: Trial, builders: readonly string[]): Promise<string | undefined>;
  cleanup(trials: readonly Trial[]): Promise<string[]>;
}
export function wrongInRuns(
  runs: readonly { name: string; status: string; conclusion: string | null }[],
): string | undefined;

export function planTrials(
  tools: string[],
  onMachine?: string[],
): {
  run: string;
  builds: (Trial & { tool: string })[];
  handover: (Trial & { from: string; to: string }) | undefined;
};

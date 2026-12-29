export interface Trial {
  name: string;
  key: string;
  item: string;
  feature: string;
  branch: string;
  otherFamily: boolean;
  independent: boolean;
}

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
}): { env: Record<string, string | undefined>; scrub(text: string): string };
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

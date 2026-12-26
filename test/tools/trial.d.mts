export interface Trial {
  name: string;
  key: string;
  item: string;
  feature: string;
  branch: string;
}

export function readSandbox(root: string): { repository: string; token: string } | undefined;
export function trialFiles(root: string): Record<string, string>;
export function namespaced(
  files: Record<string, string>,
  namespace: { key: string; feature: string; repository: string },
): Record<string, string>;
export function openSandbox(options: {
  root: string;
  repository: string;
  token: string;
  run: string;
  script: string;
  temp(name: string): string;
}): { env: Record<string, string | undefined>; scrub(text: string): string };
export function wrongInRuns(
  runs: readonly { name: string; status: string; conclusion: string | null }[],
): string | undefined;

export function planTrials(tools: string[]): {
  run: string;
  builds: (Trial & { tool: string })[];
  handover: (Trial & { from: string; to: string }) | undefined;
};

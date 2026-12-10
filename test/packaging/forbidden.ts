// Agent tools load skills, agents and plugins from these folders automatically, searching upward
// from wherever they run. Hum's own workflows in them would run, unreleased, for every contributor.

const FORBIDDEN = [
  /(^|\/)\.claude\/(skills|agents|commands)\//,
  /(^|\/)\.agents\//,
  /(^|\/)\.codex\//,
  /(^|\/)\.opencode\//,
  /(^|\/)opencode\.jsonc?$/,
];

export function forbiddenPaths(paths: string[]): string[] {
  return paths.filter((path) => FORBIDDEN.some((pattern) => pattern.test(path)));
}

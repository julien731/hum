// Where the GitHub token comes from (plan M1-4, AC-4): `GITHUB_TOKEN`, or `gh auth token` when
// that isn't set. Hum hands the token to the GitHub client and nowhere else: it is never printed,
// logged or written to a file.

import { execFile } from "node:child_process";

export interface TokenSources {
  env: Record<string, string | undefined>;
  /** The token the GitHub CLI is logged in with. Undefined when `gh` is missing or logged out. */
  gh(): Promise<string | undefined>;
}

const TIMEOUT_MS = 5000;

function ghToken(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      "gh",
      ["auth", "token"],
      { timeout: TIMEOUT_MS, shell: process.platform === "win32", windowsHide: true },
      (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined),
    );
  });
}

export const realTokenSources = (): TokenSources => ({ env: process.env, gh: ghToken });

export async function findToken(sources: TokenSources = realTokenSources()): Promise<string> {
  const fromEnv = sources.env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const fromGh = await sources.gh();
  if (fromGh) return fromGh;
  throw new Error("Hum needs a GitHub token. Set GITHUB_TOKEN, or log in with `gh auth login`.");
}

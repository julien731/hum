import { execFile } from "node:child_process";
import { HUM_VERSION, MIN_NODE_MAJOR } from "../version.js";
import type { DoctorEnv, LatestRelease } from "./doctor.js";

/** Where the latest release's version is published: the `release` branch's package manifest. */
export const RELEASE_MANIFEST_URL = "https://raw.githubusercontent.com/julien731/hum/release/plugin/package.json";

const TIMEOUT_MS = 5000;

export function toolVersion(command: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      ["--version"],
      { timeout: TIMEOUT_MS, shell: process.platform === "win32", windowsHide: true },
      (error, stdout) => resolve(error ? undefined : stdout.trim()),
    );
  });
}

export async function latestRelease(fetchImpl: typeof fetch = fetch): Promise<LatestRelease> {
  try {
    const response = await fetchImpl(RELEASE_MANIFEST_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 404) return { kind: "none" };
    if (!response.ok) return { kind: "unreachable" };
    const manifest = (await response.json()) as { version?: unknown };
    return typeof manifest.version === "string"
      ? { kind: "found", version: manifest.version }
      : { kind: "unreachable" };
  } catch {
    return { kind: "unreachable" };
  }
}

export function realDoctorEnv(): DoctorEnv {
  return {
    nodeVersion: process.versions.node,
    humVersion: HUM_VERSION,
    minNodeMajor: MIN_NODE_MAJOR,
    toolVersion,
    latestRelease: () => latestRelease(),
  };
}

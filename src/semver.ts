export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | undefined;
}

const VERSION = /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?/;
const EXACT_VERSION = new RegExp(`^${VERSION.source}$`);

/** Finds the first `X.Y.Z` version in a string such as `codex-cli 0.175.0` or `v2.4.5`. */
export function parseVersion(text: string): Version | undefined {
  return toVersion(VERSION.exec(text));
}

/** Parses a string that must be exactly a version, such as `1.2.3` or `1.2.3-beta.1`. */
export function parseExactVersion(text: string): Version | undefined {
  return toVersion(EXACT_VERSION.exec(text));
}

function toVersion(match: RegExpExecArray | null): Version | undefined {
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4],
  };
}

export function formatVersion(v: Version): string {
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? `-${v.prerelease}` : ""}`;
}

/**
 * Negative if a < b, zero if equal, positive if a > b, following semantic versioning:
 * a prerelease sorts before its release, and prerelease identifiers are compared one by one,
 * numerically when both are numbers (so beta.9 < beta.10).
 */
export function compareVersions(a: Version, b: Version): number {
  const core = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (core !== 0) return core;
  if (a.prerelease === b.prerelease) return 0;
  if (a.prerelease === undefined) return 1;
  if (b.prerelease === undefined) return -1;
  return comparePrerelease(a.prerelease.split("."), b.prerelease.split("."));
}

const NUMERIC = /^\d+$/;

function comparePrerelease(a: string[], b: string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] ?? "";
    const y = b[i] ?? "";
    if (x === y) continue;
    const xNumeric = NUMERIC.test(x);
    const yNumeric = NUMERIC.test(y);
    if (xNumeric && yNumeric) return Number(x) - Number(y);
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

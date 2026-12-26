// The changes a reviewer is always shown, however the builder scored the risk (M2/BR-15): a new
// dependency, a migration, and a path the project calls sensitive. Hum reads them from the branch
// itself, so that leaving one out of the evidence takes more than not mentioning it.

import type { Change, Comparison } from "./comparison.js";
import { pathMatcher } from "./glob.js";

const DEPENDENCY_MAPS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

/** Files that list what a project depends on, in the formats Hum can't read name by name. */
const MANIFESTS = pathMatcher([
  "**/requirements*.txt",
  "**/requirements/**/*.txt",
  "**/pyproject.toml",
  "**/Pipfile",
  "**/setup.py",
  "**/go.mod",
  "**/Cargo.toml",
  "**/Gemfile",
  "**/*.gemspec",
  "**/pom.xml",
  "**/build.gradle",
  "**/build.gradle.kts",
  "**/composer.json",
  "**/mix.exs",
  "**/Package.swift",
  "**/pubspec.yaml",
  "**/*.csproj",
]);

const MIGRATIONS = pathMatcher(
  ["**/migrations/**", "**/migration/**", "**/migrate/**", "**/db/migrate/**", "**/*.migration.*", "**/schema.prisma"],
  { ignoreCase: true },
);

function isPackageJson(path: string): boolean {
  return path === "package.json" || path.endsWith("/package.json");
}

function dependencyNames(text: string | undefined): Set<string> | undefined {
  if (text === undefined) return new Set();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const names = new Set<string>();
  if (typeof parsed !== "object" || parsed === null) return names;
  for (const map of DEPENDENCY_MAPS) {
    const listed: unknown = (parsed as Record<string, unknown>)[map];
    if (typeof listed !== "object" || listed === null) continue;
    for (const name of Object.keys(listed)) names.add(name);
  }
  return names;
}

function newDependencies(comparison: Comparison, change: Change): string[] {
  if (isPackageJson(change.path)) {
    const before = dependencyNames(comparison.before(change.from ?? change.path));
    const after = dependencyNames(comparison.after(change.path));
    if (before && after) {
      const added = [...after].filter((name) => !before.has(name)).sort();
      return added.map((name) => `New dependency: \`${name}\` in \`${change.path}\`.`);
    }
    return [`\`${change.path}\` changed and can't be read: it may add a dependency.`];
  }
  if (MANIFESTS(change.path) && comparison.addedLines(change.path).length > 0) {
    return [`\`${change.path}\` gained lines: it may add a dependency.`];
  }
  return [];
}

/**
 * One line per change a reviewer is always shown, in the order the branch lists its files.
 * `sensitivePaths` are the project's patterns, matched without regard to case.
 */
export function alwaysShown(comparison: Comparison, sensitivePaths: readonly string[]): string[] {
  const sensitive = pathMatcher(sensitivePaths, { ignoreCase: true });
  const kindOf = (path: string) => (MIGRATIONS(path) ? "Migration" : sensitive(path) ? "Sensitive path" : undefined);
  const lines: string[] = [];
  for (const change of comparison.changes) {
    if (change.kind !== "deleted") lines.push(...newDependencies(comparison, change));
    const here = kindOf(change.path);
    // A file moved out of such a path is still a change to it.
    const left = here === undefined && change.from !== undefined ? kindOf(change.from) : undefined;
    if (here !== undefined) {
      lines.push(`${here}: \`${change.path}\`${change.kind === "deleted" ? " (deleted)" : ""}.`);
    } else if (left !== undefined) {
      lines.push(`${left}: \`${change.from}\` (moved to \`${change.path}\`).`);
    }
  }
  return lines;
}

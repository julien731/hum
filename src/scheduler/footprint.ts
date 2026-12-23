// When two items would change the same thing (M2/TD-4).

import type { Footprint, SharedFileRule } from "../model/documents.js";

export interface Overlap {
  kind: "path" | "area";
  name: string;
}

export interface Collision {
  /** What both would change. Empty when the two can run together. */
  on: Overlap[];
  /** Paths both touch that an `add-only` rule covers, so they don't collide. */
  shared: string[];
}

/** A path from the project's root, without its last slash. The root itself, written `.` or `./`, is empty. */
function clean(path: string): string {
  const trimmed = path
    .trim()
    .replace(/^(\.\/)+/, "")
    .replace(/\/+$/, "");
  return trimmed === "." ? "" : trimmed;
}

/** Whether `outer` is `inner`, or a folder that holds it. */
const holds = (outer: string, inner: string) => outer === "" || outer === inner || inner.startsWith(`${outer}/`);

/** The rules on a file that one of the paths is, holds or is inside. With no path, nothing says which apply, so all do. */
export function rulesTouching(footprint: Footprint, rules: readonly SharedFileRule[]): SharedFileRule[] {
  if (footprint.paths.length === 0) return [...rules];
  const paths = footprint.paths.map(clean);
  return rules.filter((rule) => paths.some((path) => holds(clean(rule.path), path) || holds(path, clean(rule.path))));
}

/**
 * Paths are compared when both footprints list some, areas otherwise. Two paths overlap when one is,
 * or holds, the other; what they share is then the narrower of the two. An `add-only` rule lets them
 * share it when its own path is, or holds, the overlap. A `serial` rule forbids it when its path
 * touches the overlap at all: above it, or anywhere inside it.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
export function collision(a: Footprint, b: Footprint, rules: readonly SharedFileRule[]): Collision {
  if (a.paths.length === 0 || b.paths.length === 0) {
    const areas = a.areas.filter((area) => b.areas.includes(area));
    return { on: [...new Set(areas)].map((name) => ({ kind: "area", name })), shared: [] };
  }
  const on = new Set<string>();
  const shared = new Set<string>();
  for (const first of a.paths.map(clean)) {
    for (const second of b.paths.map(clean)) {
      const overlap = holds(first, second) ? second : holds(second, first) ? first : undefined;
      if (overlap === undefined) continue;
      const touching = (rule: SharedFileRule) => holds(clean(rule.path), overlap) || holds(overlap, clean(rule.path));
      const serial = rules.some((rule) => rule.rule === "serial" && touching(rule));
      const addOnly = rules.some((rule) => rule.rule === "add-only" && holds(clean(rule.path), overlap));
      (addOnly && !serial ? shared : on).add(overlap === "" ? "." : overlap);
    }
  }
  return { on: [...on].map((name) => ({ kind: "path", name })), shared: [...shared] };
}

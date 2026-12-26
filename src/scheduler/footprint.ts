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

/** The narrower of two paths when one is, or holds, the other. */
function overlapOf(first: string, second: string): string | undefined {
  if (holds(first, second)) return second;
  return holds(second, first) ? first : undefined;
}

/** Whether the rules let two items both change this path. */
function mayShare(path: string, rules: readonly SharedFileRule[]): boolean {
  const covers = (rule: SharedFileRule) => holds(clean(rule.path), path);
  const touches = (rule: SharedFileRule) => covers(rule) || holds(path, clean(rule.path));
  return (
    rules.some((rule) => rule.rule === "add-only" && covers(rule)) &&
    !rules.some((rule) => rule.rule === "serial" && touches(rule))
  );
}

/**
 * Paths are compared when both footprints list some, areas otherwise. Two paths overlap when one is,
 * or holds, the other; what they share is then the narrower of the two. An `add-only` rule lets them
 * share it when its own path is, or holds, the overlap. A `serial` rule forbids it when its path
 * touches the overlap at all: above it, or anywhere inside it.
 */
export function collision(a: Footprint, b: Footprint, rules: readonly SharedFileRule[]): Collision {
  if (a.paths.length === 0 || b.paths.length === 0) {
    const areas = a.areas.filter((area) => b.areas.includes(area));
    return { on: [...new Set(areas)].map((name) => ({ kind: "area", name })), shared: [] };
  }
  const on = new Set<string>();
  const shared = new Set<string>();
  for (const first of a.paths.map(clean)) {
    for (const second of b.paths.map(clean)) {
      const overlap = overlapOf(first, second);
      if (overlap === undefined) continue;
      (mayShare(overlap, rules) ? shared : on).add(overlap || ".");
    }
  }
  return { on: [...on].map((name) => ({ kind: "path", name })), shared: [...shared] };
}

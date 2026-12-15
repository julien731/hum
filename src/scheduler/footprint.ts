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

const clean = (path: string) => path.trim().replace(/^\.\//, "").replace(/\/+$/, "");

/** Whether `outer` is `inner`, or a folder that holds it. */
const holds = (outer: string, inner: string) => outer === inner || inner.startsWith(`${outer}/`);

/**
 * Paths are compared when both footprints list some, areas otherwise. Two paths overlap when one is,
 * or holds, the other; what they share is then the narrower of the two. A rule covers that overlap
 * when its own path is, or holds, it: `serial` wins over `add-only` when both do.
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
      const overlap = holds(first, second) ? second : holds(second, first) ? first : undefined;
      if (overlap === undefined) continue;
      const covering = rules.filter((rule) => holds(clean(rule.path), overlap));
      const addOnly = covering.length > 0 && covering.every((rule) => rule.rule === "add-only");
      (addOnly ? shared : on).add(overlap);
    }
  }
  return { on: [...on].map((name) => ({ kind: "path", name })), shared: [...shared] };
}

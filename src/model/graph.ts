import type { WorkItem } from "./documents.js";

type Node = Pick<WorkItem, "id" | "dependsOn">;

/** Dependencies that name an item the plan doesn't have, each with its own line. */
export function unknownDependencies(items: readonly Node[]): Array<{ item: string; dependency: string; line: number }> {
  const ids = new Set(items.map((item) => item.id));
  return items.flatMap((item) =>
    item.dependsOn
      .filter((dep) => !ids.has(dep.item))
      .map((dep) => ({ item: item.id, dependency: dep.item, line: dep.line })),
  );
}

/** The items around a cycle, from the one that comes first in the plan and back to it. */
function fromEarliest(cycle: readonly string[], order: ReadonlyMap<string, number>): string[] {
  const first = cycle.reduce((a, b) => ((order.get(a) ?? 0) <= (order.get(b) ?? 0) ? a : b));
  const start = cycle.indexOf(first);
  return [...cycle.slice(start), ...cycle.slice(0, start), first];
}

/**
 * Every dependency cycle, each as the list of items around it, starting from the item that comes
 * first in the plan (for example `["A", "B", "A"]`). Each cycle is reported once.
 */
export function dependencyCycles(items: readonly Node[]): string[][] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const order = new Map(items.map((item, index) => [item.id, index]));
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const report = (cycle: readonly string[]) => {
    const key = [...cycle].sort().join(" ");
    if (seen.has(key)) return;
    seen.add(key);
    cycles.push(fromEarliest(cycle, order));
  };

  const visit = (id: string) => {
    state.set(id, "visiting");
    stack.push(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!byId.has(dep.item)) continue;
      const reached = state.get(dep.item);
      if (reached === "visiting") report(stack.slice(stack.indexOf(dep.item)));
      else if (reached === undefined) visit(dep.item);
    }
    stack.pop();
    state.set(id, "done");
  };

  for (const item of items) if (state.get(item.id) === undefined) visit(item.id);
  return cycles;
}

/**
 * Items ordered so that every item comes after the items it depends on. Among items that are free
 * to go, the plan's own order wins. Returns undefined when there is a cycle.
 */
export function topologicalOrder(items: readonly Node[]): string[] | undefined {
  const ids = new Set(items.map((item) => item.id));
  const remaining = new Map(
    items.map((item) => [item.id, new Set(item.dependsOn.map((dep) => dep.item).filter((dep) => ids.has(dep)))]),
  );
  const result: string[] = [];
  while (remaining.size > 0) {
    const next = items.find((item) => remaining.get(item.id)?.size === 0);
    if (!next) return undefined;
    result.push(next.id);
    remaining.delete(next.id);
    for (const deps of remaining.values()) deps.delete(next.id);
  }
  return result;
}

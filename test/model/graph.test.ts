import { describe, expect, it } from "vitest";
import { dependencyCycles, topologicalOrder, unknownDependencies } from "../../src/model/graph.js";

/** Builds items from `{ A: ["B"] }`, meaning A depends on B. */
function items(graph: Record<string, string[]>) {
  return Object.entries(graph).map(([id, deps]) => ({
    id,
    dependsOn: deps.map((item) => ({ item, reason: "r", line: 1 })),
  }));
}

describe("dependency graph", () => {
  it("orders a diamond so each item follows its dependencies", () => {
    // D depends on B and C, which both depend on A.
    const diamond = items({ D: ["B", "C"], C: ["A"], B: ["A"], A: [] });
    expect(dependencyCycles(diamond)).toEqual([]);
    expect(topologicalOrder(diamond)).toEqual(["A", "C", "B", "D"]);
  });

  it("keeps the plan's order among items that are free to go", () => {
    expect(topologicalOrder(items({ A: [], B: [], C: ["A"] }))).toEqual(["A", "B", "C"]);
  });

  it("finds unknown dependencies and ignores them when ordering", () => {
    const graph = items({ A: ["Z"], B: ["A", "Y"] });
    expect(unknownDependencies(graph)).toEqual([
      { item: "A", dependency: "Z", line: 1 },
      { item: "B", dependency: "Y", line: 1 },
    ]);
    expect(topologicalOrder(graph)).toEqual(["A", "B"]);
  });

  it("reports each cycle once, starting from the earliest item in the plan", () => {
    const graph = items({ A: ["C"], B: ["A"], C: ["B"], D: ["D"], E: [] });
    expect(dependencyCycles(graph)).toEqual([
      ["A", "C", "B", "A"],
      ["D", "D"],
    ]);
    expect(topologicalOrder(graph)).toBeUndefined();
  });

  it("reports cycles that share an item in the order it finds them, and one per set of items", () => {
    const shared = items({ A: ["B", "C"], B: ["A"], C: ["A"] });
    expect(dependencyCycles(shared)).toEqual([
      ["A", "B", "A"],
      ["A", "C", "A"],
    ]);
    const bothWays = items({ A: ["B", "C"], B: ["C", "A"], C: ["A", "B"] });
    expect(dependencyCycles(bothWays)).toEqual([
      ["A", "B", "C", "A"],
      ["B", "C", "B"],
      ["A", "B", "A"],
    ]);
  });

  it("ignores a dependency the plan doesn't have when looking for cycles", () => {
    expect(dependencyCycles(items({ A: ["Z", "B"], B: ["A"] }))).toEqual([["A", "B", "A"]]);
  });

  it("finds a cycle reached from an item outside it", () => {
    expect(dependencyCycles(items({ A: ["B"], B: ["C"], C: ["B"] }))).toEqual([["B", "C", "B"]]);
  });
});

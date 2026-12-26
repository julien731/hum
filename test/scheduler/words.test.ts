import { describe, expect, it } from "vitest";
import { reasonText } from "../../src/scheduler/words.js";

describe("the words of a collision", () => {
  it.each([
    ["running", "running"],
    ["in-review", "in review"],
    ["blocked", "blocked"],
    ["ready", "under way"],
    ["approved", "under way"],
  ] as const)("says an item whose state is %s is %s", (state, words) => {
    expect(reasonText({ kind: "collision", with: "L-1", state, on: [{ kind: "path", name: "src/a" }] })).toBe(
      `collides with L-1, which is ${words}, on src/a`,
    );
  });
});

import { describe, expect, it } from "vitest";
import type { Footprint, SharedFileRule } from "../../src/model/documents.js";
import { collision } from "../../src/scheduler/footprint.js";

const paths = (...list: string[]): Footprint => ({ areas: ["lists"], paths: list });
const areas = (...list: string[]): Footprint => ({ areas: list, paths: [] });
const rule = (path: string, kind: SharedFileRule["rule"]): SharedFileRule => ({ path, rule: kind, reason: "Because." });

describe("when two footprints collide", () => {
  it("on a path both list", () => {
    expect(collision(paths("src/lists/list.ts", "README.md"), paths("src/lists/list.ts"), [])).toEqual({
      on: [{ kind: "path", name: "src/lists/list.ts" }],
      shared: [],
    });
  });

  it("on a file inside a folder the other lists, either way round", () => {
    const on = [{ kind: "path", name: "src/lists/list.ts" }];
    expect(collision(paths("src/lists/"), paths("src/lists/list.ts"), []).on).toEqual(on);
    expect(collision(paths("./src/lists/list.ts"), paths("src/lists"), []).on).toEqual(on);
  });

  it("not on paths that only start alike", () => {
    expect(collision(paths("src/list"), paths("src/lists/list.ts", "src/list.ts"), []).on).toEqual([]);
  });

  it("not on areas, once both list paths", () => {
    expect(collision(paths("src/a.ts"), paths("src/b.ts"), [])).toEqual({ on: [], shared: [] });
  });

  it("on a shared area when either lists no path", () => {
    const on = [{ kind: "area", name: "lists" }];
    expect(collision(areas("lists", "units"), paths("src/units/"), []).on).toEqual(on);
    expect(collision(paths("src/units/"), areas("lists", "units"), []).on).toEqual(on);
    expect(collision(areas("recipes"), areas("lists"), []).on).toEqual([]);
  });

  it("never on a path under an add-only rule, which is reported as shared", () => {
    const rules = [rule("src/i18n/", "add-only")];
    expect(collision(paths("src/i18n/en.json"), paths("src/i18n/"), rules)).toEqual({
      on: [],
      shared: ["src/i18n/en.json"],
    });
  });

  it("on a folder both list, even when an add-only rule covers one file inside it", () => {
    const rules = [rule("src/i18n/en.json", "add-only")];
    expect(collision(paths("src/i18n/"), paths("src/i18n/"), rules).on).toEqual([{ kind: "path", name: "src/i18n" }]);
  });

  it("on an add-only folder both list when a serial rule covers a file inside it", () => {
    const rules = [rule("src/", "add-only"), rule("src/schema.ts", "serial")];
    expect(collision(paths("src/"), paths("src/"), rules)).toEqual({ on: [{ kind: "path", name: "src" }], shared: [] });
    expect(collision(paths("src/lists/"), paths("src/"), rules)).toEqual({ on: [], shared: ["src/lists"] });
  });

  it("on any path when the other lists the project's root, however it is written", () => {
    const on = [{ kind: "path", name: "src/schema.ts" }];
    for (const root of [".", "./", "././"]) {
      expect(collision(paths(root), paths("src/schema.ts"), []).on).toEqual(on);
      expect(collision(paths("src/schema.ts"), paths(root), []).on).toEqual(on);
    }
    expect(collision(paths("."), paths("./"), []).on).toEqual([{ kind: "path", name: "." }]);
    expect(collision(paths("./"), paths("docs/"), [rule(".", "add-only")])).toEqual({ on: [], shared: ["docs"] });
  });

  it("on each path once, in the order of the first footprint, then of the second", () => {
    const first = paths("src/b/", "src/a/", "src/a/list.ts");
    const second = paths("src/a/list.ts", "src/a/", "src/b/x.ts", "src/a/unit.ts");
    expect(collision(first, second, []).on.map(({ name }) => name)).toEqual([
      "src/b/x.ts",
      "src/a/list.ts",
      "src/a",
      "src/a/unit.ts",
    ]);
    expect(collision(areas("b", "a", "b"), areas("a", "b"), []).on.map(({ name }) => name)).toEqual(["b", "a"]);
  });

  it("always on a path under a serial rule, even inside an add-only folder", () => {
    const rules = [rule("db/", "add-only"), rule("db/migrations/", "serial")];
    expect(collision(paths("db/migrations/004.sql", "db/seed.sql"), paths("db/"), rules)).toEqual({
      on: [{ kind: "path", name: "db/migrations/004.sql" }],
      shared: ["db/seed.sql"],
    });
  });
});

import { describe, expect, it } from "vitest";
import { alwaysShown } from "../../src/checks/shown.js";
import { DEFAULT_SENSITIVE_PATHS } from "../../src/formats/config.js";
import { comparisonOf, type Files } from "./compare.js";

const shown = (before: Files, after: Files, sensitive: readonly string[] = DEFAULT_SENSITIVE_PATHS) =>
  alwaysShown(comparisonOf(before, after), sensitive);

const manifest = (dependencies: Record<string, string>, devDependencies: Record<string, string> = {}) =>
  `${JSON.stringify({ name: "recipe-box", dependencies, devDependencies }, null, 2)}\n`;

describe("the changes a reviewer is always shown", () => {
  it("are none for a branch that changes ordinary code", () => {
    expect(shown({ "src/lists/list.ts": "a\n" }, { "src/lists/list.ts": "b\n", "src/lists/add.ts": "c\n" })).toEqual(
      [],
    );
  });

  it("name each new dependency of a package.json, and not one whose version changed", () => {
    const before = { "package.json": manifest({ yaml: "2.0.0" }) };
    const after = {
      "package.json": manifest({ yaml: "2.1.0", zod: "4.0.0" }, { vitest: "5.0.0" }),
      "apps/web/package.json": manifest({ react: "19.0.0" }),
    };

    expect(shown(before, after)).toEqual([
      "New dependency: `react` in `apps/web/package.json`.",
      "New dependency: `vitest` in `package.json`.",
      "New dependency: `zod` in `package.json`.",
    ]);
    expect(shown(after, before)).toEqual([]);
  });

  it("say so when a package.json can't be read", () => {
    expect(shown({ "package.json": manifest({}) }, { "package.json": "{ not json" })).toEqual([
      "`package.json` changed and can't be read: it may add a dependency.",
    ]);
  });

  it.each([
    "requirements.txt",
    "requirements/dev.txt",
    "services/api/pyproject.toml",
    "go.mod",
    "Cargo.toml",
    "Gemfile",
    "pom.xml",
  ])("flag a %s that gained lines", (path) => {
    expect(shown({ [path]: "one\n" }, { [path]: "one\ntwo\n" })).toEqual([
      `\`${path}\` gained lines: it may add a dependency.`,
    ]);
    expect(shown({ [path]: "one\ntwo\n" }, { [path]: "one\n" })).toEqual([]);
  });

  it("name each migration, added, changed or deleted", () => {
    const before = { "db/migrations/003_units.sql": "a\n", "db/migrations/002_old.sql": "a\n" };
    const after = { "db/migrations/003_units.sql": "b\n", "db/migrations/004_lists.sql": "c\n" };

    expect(shown(before, after)).toEqual([
      "Migration: `db/migrations/002_old.sql` (deleted).",
      "Migration: `db/migrations/003_units.sql`.",
      "Migration: `db/migrations/004_lists.sql`.",
    ]);
    expect(shown({}, { "prisma/schema.prisma": "model List {}\n" })).toEqual(["Migration: `prisma/schema.prisma`."]);
  });

  it("name each path the project calls sensitive, whatever its case", () => {
    const after = { "src/Auth/token.ts": "a\n", "src/payments/charge.ts": "b\n", "src/lists/list.ts": "c\n" };

    expect(shown({}, after)).toEqual([
      "Sensitive path: `src/Auth/token.ts`.",
      "Sensitive path: `src/payments/charge.ts`.",
    ]);
  });

  it("name a file moved out of a sensitive path or a migrations folder, by the path it left", () => {
    const moved = alwaysShown(
      comparisonOf(
        { "src/auth/verify.ts": "a\n", "db/migrations/004_ticked.sql": "b\n", "src/lists/list.ts": "c\n" },
        { "src/helpers/verify.ts": "a\n", "db/old/004_ticked.sql": "b\n", "src/lists/all.ts": "c\n" },
        {
          "src/helpers/verify.ts": "src/auth/verify.ts",
          "db/old/004_ticked.sql": "db/migrations/004_ticked.sql",
          "src/lists/all.ts": "src/lists/list.ts",
        },
      ),
      DEFAULT_SENSITIVE_PATHS,
    );

    expect(moved).toEqual([
      "Migration: `db/migrations/004_ticked.sql` (moved to `db/old/004_ticked.sql`).",
      "Sensitive path: `src/auth/verify.ts` (moved to `src/helpers/verify.ts`).",
    ]);
  });

  it("name a file moved into or inside such a path once, by where it is", () => {
    const moved = alwaysShown(
      comparisonOf(
        { "src/helpers/verify.ts": "a\n", "src/auth/token.ts": "b\n" },
        { "src/auth/verify.ts": "a\n", "src/auth/tokens.ts": "b\n" },
        { "src/auth/verify.ts": "src/helpers/verify.ts", "src/auth/tokens.ts": "src/auth/token.ts" },
      ),
      DEFAULT_SENSITIVE_PATHS,
    );

    expect(moved).toEqual(["Sensitive path: `src/auth/tokens.ts`.", "Sensitive path: `src/auth/verify.ts`."]);
  });

  it("take the project's own patterns in place of Hum's", () => {
    const after = { "src/auth/token.ts": "a\n", "src/pricing/rates.ts": "b\n" };

    expect(shown({}, after, ["src/pricing/"])).toEqual(["Sensitive path: `src/pricing/rates.ts`."]);
    expect(shown({}, after, [])).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { pathMatcher } from "../../src/checks/glob.js";
import { DEFAULT_SENSITIVE_PATHS, DEFAULT_TEST_FILES } from "../../src/formats/config.js";

describe("a path pattern", () => {
  it.each([
    ["src/*.ts", "src/list.ts", true],
    ["src/*.ts", "src/lists/list.ts", false],
    ["src/**/*.ts", "src/list.ts", true],
    ["src/**/*.ts", "src/lists/deep/list.ts", true],
    ["**/*.test.*", "list.test.ts", true],
    ["**/*.test.*", "src/lists/list.test.tsx", true],
    ["test/**", "test/lists/list.js", true],
    ["test/**", "src/test/list.js", false],
    ["db/migrations/", "db/migrations/004.sql", true],
    ["db/migrations/", "db/migrations.md", false],
    ["./src/list.ts", "src/list.ts", true],
    ["/src/list.ts", "src/list.ts", true],
    ["src/list.?s", "src/list.ts", true],
    ["src/list.?s", "src/list.tsx", false],
    ["src/a+b(1).ts", "src/a+b(1).ts", true],
    ["src/a.ts", "src/axts", false],
  ])("%s on %s: %s", (pattern, path, matches) => {
    expect(pathMatcher([pattern])(path)).toBe(matches);
  });

  it("minds the case of a path unless told not to", () => {
    expect(pathMatcher(["**/*auth*"])("src/Auth.ts")).toBe(false);
    expect(pathMatcher(["**/*auth*"], { ignoreCase: true })("src/Auth.ts")).toBe(true);
  });

  it("matches nothing when there is no pattern", () => {
    expect(pathMatcher([])("src/list.ts")).toBe(false);
  });
});

describe("the test files Hum knows without being told", () => {
  const isTest = pathMatcher(DEFAULT_TEST_FILES);

  it.each([
    "src/lists/list.test.ts",
    "src/lists/list.spec.js",
    "lists/list_test.go",
    "spec/models/list_spec.rb",
    "tests/test_list.py",
    "lists/test_list.py",
    "src/test/java/lists/ListTest.java",
    "Lists.Tests/ListTests.cs",
    "src/lists/__tests__/list.js",
    "test/lists/list.js",
  ])("%s", (path) => {
    expect(isTest(path)).toBe(true);
  });

  it.each(["src/lists/list.ts", "src/latest.ts", "docs/testing.md", "src/contest/entry.ts"])("not %s", (path) => {
    expect(isTest(path)).toBe(false);
  });
});

describe("the paths Hum takes for sensitive without being told", () => {
  const isSensitive = pathMatcher(DEFAULT_SENSITIVE_PATHS, { ignoreCase: true });

  it.each([
    "src/auth/token.ts",
    "src/users/LoginForm.tsx",
    "app/models/password_reset.rb",
    "src/payments/charge.ts",
    "src/billing/invoice.ts",
    "db/migrations/004_add_list.sql",
    "config/secrets.yml",
    ".env.production",
    "deploy/server.pem",
  ])("%s", (path) => {
    expect(isSensitive(path)).toBe(true);
  });

  it.each(["src/lists/list.ts", "README.md", "src/authors/list.ts"])("not %s", (path) => {
    expect(isSensitive(path)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { compareVersions, formatVersion, parseExactVersion, parseVersion } from "../src/semver.js";

function v(text: string) {
  const version = parseVersion(text);
  if (!version) throw new Error(`no version in ${text}`);
  return version;
}

describe("parseVersion", () => {
  it.each([
    ["2.1.340 (Claude Code)", "2.1.340"],
    ["codex-cli 0.175.0", "0.175.0"],
    ["opencode v2.4.5", "2.4.5"],
    ["0.0.0-dev", "0.0.0-dev"],
  ])("reads %s", (text, expected) => {
    expect(formatVersion(v(text))).toBe(expected);
  });

  it("returns undefined when there is no version", () => {
    expect(parseVersion("command not found")).toBeUndefined();
  });
});

describe("compareVersions", () => {
  it.each([
    ["1.0.0", "1.0.1", -1],
    ["1.2.0", "1.10.0", -1],
    ["2.0.0", "1.99.99", 1],
    ["1.0.0", "1.0.0", 0],
    ["1.0.0-dev", "1.0.0", -1],
    ["1.0.0", "1.0.0-dev", 1],
    ["1.0.0-alpha", "1.0.0-beta", -1],
    // Prerelease identifiers compare one by one, numbers numerically (semver 2.0.0, rule 11).
    ["1.0.0-beta.9", "1.0.0-beta.10", -1],
    ["1.0.0-beta.10", "1.0.0-beta.9", 1],
    ["1.0.0-rc.2", "1.0.0-rc.11", -1],
    ["1.0.0-1", "1.0.0-alpha", -1],
    ["1.0.0-alpha", "1.0.0-alpha.1", -1],
    ["1.0.0-alpha.1", "1.0.0-alpha.beta", -1],
    ["1.0.0-beta.11", "1.0.0-rc.1", -1],
    ["1.0.0-beta.2", "1.0.0-beta.2", 0],
  ])("%s vs %s", (a, b, sign) => {
    expect(Math.sign(compareVersions(v(a), v(b)))).toBe(sign);
  });
});

describe("parseExactVersion", () => {
  it.each(["1.2.3", "0.1.0-beta.10", "1.0.0-x-y.1"])("accepts %s", (text) => {
    expect(formatVersion(parseExactVersion(text) ?? v("0.0.0"))).toBe(text);
  });

  it.each(["v1.2.3", "1.2", "1.2.3 ", "1.2.3-", "1.2.3-beta..1", "1.2.3; rm -rf /", ""])("refuses %j", (text) => {
    expect(parseExactVersion(text)).toBeUndefined();
  });
});

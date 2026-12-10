import { describe, expect, it } from "vitest";
import { compareVersions, formatVersion, parseVersion } from "../src/semver.js";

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
  ])("%s vs %s", (a, b, sign) => {
    expect(Math.sign(compareVersions(v(a), v(b)))).toBe(sign);
  });
});

// Release helper, run by .github/workflows/release.yml from the repository root.
//
//   node tools/release.mjs check <version>  fails unless <version> is valid, not yet tagged,
//                                           and higher than the version on the release branch
//   node tools/release.mjs set <version>    writes <version> into both plugin manifests
//   node tools/release.mjs npm-tag <version> prints the npm distribution tag: `next` for a
//                                           prerelease, `latest` otherwise

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
// Node 22.18+ loads TypeScript directly; this is the same comparison `hum doctor` uses.
import { compareVersions, parseExactVersion } from "../src/semver.ts";

const MANIFESTS = ["plugin/package.json", "plugin/.claude-plugin/plugin.json"];

function git(...args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

const [action, version] = process.argv.slice(2);
if (!["check", "set", "npm-tag"].includes(action ?? "") || !version) {
  fail("usage: node tools/release.mjs check|set|npm-tag <version>");
}
const next = parseExactVersion(version);
if (!next) fail(`"${version}" is not a version like 1.2.3 or 1.2.3-beta.1`);

if (action === "npm-tag") {
  // npm refuses to publish a prerelease without an explicit tag, and `latest` must stay a stable release.
  console.log(next.prerelease === undefined ? "latest" : "next");
} else if (action === "check") {
  if (git("rev-parse", "--verify", "--quiet", `refs/tags/v${version}`)) fail(`tag v${version} already exists`);
  const released = git("show", "origin/release:plugin/package.json");
  if (released) {
    const current = JSON.parse(released).version;
    const last = parseExactVersion(current);
    if (last && compareVersions(next, last) <= 0) fail(`${version} is not higher than the last release, ${current}`);
    console.log(`release: ${current} → ${version}`);
  } else {
    console.log(`release: first release, ${version}`);
  }
} else {
  for (const path of MANIFESTS) {
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.version = version;
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  console.log(`release: set ${version} in ${MANIFESTS.join(" and ")}`);
}

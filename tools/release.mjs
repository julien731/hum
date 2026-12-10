// Release helper, run by .github/workflows/release.yml from the repository root.
//
//   node tools/release.mjs check <version>  fails unless <version> is valid, not yet tagged,
//                                           and higher than the version on the release branch
//   node tools/release.mjs set <version>    writes <version> into both plugin manifests

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const MANIFESTS = ["plugin/package.json", "plugin/.claude-plugin/plugin.json"];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parse(version) {
  const match = SEMVER.exec(version);
  if (!match) return undefined;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] };
}

function greater(a, b) {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
  if (a.pre === b.pre) return false;
  if (a.pre === undefined) return true;
  if (b.pre === undefined) return false;
  return a.pre > b.pre;
}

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
if (!["check", "set"].includes(action ?? "") || !version) {
  fail("usage: node tools/release.mjs check|set <version>");
}
const next = parse(version);
if (!next) fail(`"${version}" is not a version like 1.2.3 or 1.2.3-beta.1`);

if (action === "check") {
  if (git("rev-parse", "--verify", "--quiet", `refs/tags/v${version}`)) fail(`tag v${version} already exists`);
  const released = git("show", "origin/release:plugin/package.json");
  if (released) {
    const current = JSON.parse(released).version;
    const last = parse(current);
    if (last && !greater(next, last)) fail(`${version} is not higher than the last release, ${current}`);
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

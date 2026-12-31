// docs/workflow.md is the first page a person reads, and it repeats what other pages hold: a
// configuration, and links into each of them. Both are checked here so they can't drift.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { repoRoot } from "../helpers.js";

const PAGE = "docs/workflow.md";
const page = readFileSync(join(repoRoot, PAGE), "utf8");

function outsideCode(text: string): string[] {
  let fence: string | undefined;
  return text.split("\n").filter((line) => {
    const mark = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark !== undefined && (fence === undefined || fence === mark)) {
      fence = fence === undefined ? mark : undefined;
      return false;
    }
    return fence === undefined;
  });
}

// GitHub's anchor for a heading: lower case, punctuation dropped, a hyphen for each space.
function anchors(text: string): Set<string> {
  const found = new Set<string>();
  for (const line of outsideCode(text)) {
    const title = /^#{1,6}\s+(.*)$/.exec(line)?.[1];
    if (title === undefined) continue;
    found.add(
      title
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, "")
        .replace(/ /g, "-"),
    );
  }
  return found;
}

function links(text: string): Array<{ target: string; file: string; anchor: string | undefined }> {
  const found = [];
  for (const match of outsideCode(text)
    .join("\n")
    .matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1] ?? "";
    if (/^[a-z]+:/.test(target)) continue;
    const [path, anchor] = target.split("#");
    found.push({ target, file: path === "" ? PAGE : join(dirname(PAGE), path ?? ""), anchor });
  }
  return found;
}

describe("docs/workflow.md", () => {
  it("shows a configuration Hum accepts", () => {
    const example = /```yaml\n(control_room:[\s\S]*?)\n```/.exec(page)?.[1];
    expect(example).toBeDefined();
    expect(parseConfig(example ?? "", "config.yaml").diagnostics).toEqual([]);
  });

  it("covers every step from the settings to the merge", () => {
    for (const step of ["hum/config.yaml", "hum:spec", "hum:plan", "hum sync", "hum next", "hum:build", "Merge it"]) {
      expect(page).toContain(step);
    }
  });

  it.each(links(page))("links to $target, which is there", ({ file, anchor }) => {
    expect(existsSync(join(repoRoot, file))).toBe(true);
    if (anchor !== undefined) expect(anchors(readFileSync(join(repoRoot, file), "utf8"))).toContain(anchor);
  });

  it("is linked from the README", () => {
    expect(readFileSync(join(repoRoot, "README.md"), "utf8")).toContain("](docs/workflow.md)");
  });
});

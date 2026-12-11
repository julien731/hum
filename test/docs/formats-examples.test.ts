// Every example in docs/formats.md is copied from a test fixture, so it can't drift from what Hum
// accepts (M1-2 AC-10). An example is a code block after `<!-- example: <fixture path> -->`.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../helpers.js";

const doc = readFileSync(join(repoRoot, "docs/formats.md"), "utf8");

function examples(text: string): Array<{ source: string; body: string; line: number }> {
  const lines = text.split("\n");
  const found: Array<{ source: string; body: string; line: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const source = /^<!-- example: (\S+) -->$/.exec(lines[i] ?? "")?.[1];
    if (!source) continue;
    const fence = /^(`{3,}|~{3,})/.exec(lines[i + 1] ?? "")?.[1];
    if (!fence) throw new Error(`docs/formats.md:${i + 1}: an example marker must be followed by a code block`);
    const end = lines.findIndex((line, n) => n > i + 1 && line === fence);
    found.push({ source, body: lines.slice(i + 2, end).join("\n"), line: i + 1 });
  }
  return found;
}

describe("docs/formats.md", () => {
  const list = examples(doc);

  it("has an example for each format", () => {
    expect(new Set(list.map((e) => e.source)).size).toBe(6);
  });

  it.each(list)("example on line $line is copied from $source", ({ source, body }) => {
    expect(existsSync(join(repoRoot, source))).toBe(true);
    expect(readFileSync(join(repoRoot, source), "utf8")).toContain(body);
  });
});

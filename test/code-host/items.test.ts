import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { PullRequest } from "../../src/code-host/contract.js";
import { currentPullRequest, readItemPullRequests } from "../../src/code-host/items.js";
import { MemoryCodeHost } from "../../src/code-host/memory.js";
import { MemoryRoom } from "../../src/control-room/memory/room.js";
import { trustPolicy } from "../../src/trust/trust.js";
import { repoRoot } from "../helpers.js";

const marker = (item: string) => `<!-- hum:evidence item=${item} -->\n## Intent\n\nDelivers ${item}.`;

function setup() {
  const tracker = new MemoryRoom({ owner: "olive", collaborators: ["colin"] });
  const host = new MemoryCodeHost();
  const read = () => readItemPullRequests(host, trustPolicy(tracker.as("olive"), ["sam-cook"]));
  return { host, read };
}

describe("an item's pull requests", () => {
  it("are the ones a trusted person opened with the item's evidence marker", async () => {
    const { host, read } = setup();
    const first = host.open({ author: "olive", description: marker("SL-1") });
    const second = host.open({ author: "Colin", description: marker("SL-1") });
    const allowed = host.open({ author: "sam-cook", description: marker("SL-2") });

    const { byItem, ignored } = await read();

    expect(byItem.get("SL-1")?.map((pull) => pull.number)).toEqual([first, second]);
    expect(byItem.get("SL-2")?.map((pull) => pull.number)).toEqual([allowed]);
    expect(ignored).toBe(0);
  });

  it("leave out, and count, one an outsider opened with an item's marker", async () => {
    const { host, read } = setup();
    const outsider = host.open({ author: "mallory", description: marker("SL-1") });
    host.merge(outsider, "mallory");
    host.open({ author: "", description: marker("SL-2") });

    const { byItem, ignored } = await read();

    expect([...byItem.keys()]).toEqual([]);
    expect(ignored).toBe(2);
  });

  it("leave out a pull request with no marker, without counting it", async () => {
    const { host, read } = setup();
    host.open({ author: "olive", description: "Delivers SL-1, by hand." });
    host.open({ author: "mallory", description: "Fixes a typo." });

    expect(await read()).toEqual({ byItem: new Map(), ignored: 0 });
  });
});

describe("the pull request that says where an item stands", () => {
  const pull = (number: number, state: PullRequest["state"]): PullRequest => ({
    number,
    author: "olive",
    state,
    branch: `patch-${number}`,
    description: "",
    openedAt: "2026-01-05T09:00:00.000Z",
  });

  it("is the merged one, whatever was opened since", () => {
    expect(currentPullRequest([pull(1, "closed"), pull(2, "merged"), pull(3, "draft")])?.number).toBe(2);
  });

  it("is otherwise the open one opened last", () => {
    expect(currentPullRequest([pull(1, "ready"), pull(2, "draft"), pull(3, "closed")])?.number).toBe(2);
  });

  it("is none when every one was closed without being merged", () => {
    expect(currentPullRequest([pull(1, "closed")])).toBeUndefined();
    expect(currentPullRequest([])).toBeUndefined();
  });
});

// Listing pull requests anywhere else would let an outsider's pull request pass for an item's.
describe("the trust rules are the only reader of pull requests", () => {
  const source = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return source(path);
      return entry.name.endsWith(".ts") ? [path] : [];
    });

  it("nothing in src/ calls listPullRequests but src/code-host/items.ts", () => {
    const callers = source(join(repoRoot, "src"))
      .filter((path) => /\.listPullRequests\(/.test(readFileSync(path, "utf8")))
      .map((path) => relative(repoRoot, path));
    expect(callers).toEqual(["src/code-host/items.ts"]);
  });
});

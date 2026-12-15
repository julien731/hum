// What every code host must do. Each implementation's test file calls `codeHostContract` with a
// factory, so the GitHub one and the one held in memory run exactly the same tests.

import { describe, expect, it } from "vitest";
import type { CodeHost } from "../../src/code-host/contract.js";

export interface CodeHostHarness {
  host: CodeHost;
  /** What people do to pull requests by hand. `open` returns the pull request's number. */
  open(opened: { author: string; description?: string; files?: string[]; draft?: boolean }): number;
  markReady(number: number): void;
  merge(number: number, by: string): void;
  close(number: number): void;
}

export function codeHostContract(name: string, factory: () => CodeHostHarness): void {
  describe(`${name}: the code-host contract`, () => {
    it("lists pull requests oldest first, with who opened each and what it says", async () => {
      const { host, open } = factory();
      const first = open({ author: "olive", description: "Adds the list." });
      const second = open({ author: "mallory", description: "Fixes a typo." });

      expect(await host.listPullRequests()).toMatchObject([
        { number: first, author: "olive", state: "ready", description: "Adds the list." },
        { number: second, author: "mallory", state: "ready", description: "Fixes a typo." },
      ]);
    });

    it("tells a draft from a pull request marked ready, and says when each step happened", async () => {
      const { host, open, markReady, merge } = factory();
      const number = open({ author: "olive", draft: true });

      const [draft] = await host.listPullRequests();
      expect(draft).toMatchObject({ state: "draft" });
      expect(draft?.readyAt).toBeUndefined();
      expect(draft?.mergedAt).toBeUndefined();

      markReady(number);
      const [ready] = await host.listPullRequests();
      expect(ready).toMatchObject({ state: "ready", openedAt: draft?.openedAt });
      expect(Date.parse(ready?.readyAt ?? "")).toBeGreaterThan(Date.parse(ready?.openedAt ?? ""));

      merge(number, "colin");
      const [merged] = await host.listPullRequests();
      expect(merged).toMatchObject({ state: "merged", mergedBy: "colin", readyAt: ready?.readyAt });
      expect(Date.parse(merged?.mergedAt ?? "")).toBeGreaterThan(Date.parse(merged?.readyAt ?? ""));
    });

    it("counts a pull request that was never a draft as ready since it was opened", async () => {
      const { host, open } = factory();
      open({ author: "olive" });

      const [pull] = await host.listPullRequests();
      expect(pull?.readyAt).toBe(pull?.openedAt);
    });

    it("reports a pull request closed without being merged as closed", async () => {
      const { host, open, close } = factory();
      close(open({ author: "olive" }));

      const [pull] = await host.listPullRequests();
      expect(pull).toMatchObject({ state: "closed" });
      expect(pull?.mergedBy).toBeUndefined();
    });

    it("lists the files a pull request changes", async () => {
      const { host, open } = factory();
      const number = open({ author: "olive", files: ["src/lists/list.ts", "db/migrations/004.sql"] });
      const empty = open({ author: "olive", draft: true });

      expect(await host.changedFiles(number)).toEqual(["src/lists/list.ts", "db/migrations/004.sql"]);
      expect(await host.changedFiles(empty)).toEqual([]);
    });
  });
}

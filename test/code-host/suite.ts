// What every code host must do. Each implementation's test file calls `codeHostContract` with a
// factory, so the GitHub one and the one held in memory run exactly the same tests.

import { describe, expect, it } from "vitest";
import type { CiCheck, CodeHost } from "../../src/code-host/contract.js";

export interface CodeHostHarness {
  host: CodeHost;
  /** What people do to pull requests by hand. `open` returns the pull request's number. */
  open(opened: { author: string; description?: string; files?: string[]; draft?: boolean }): number;
  markReady(number: number): void;
  merge(number: number, by: string): void;
  close(number: number): void;
  /** A branch someone pushed with git. */
  push(branch: string, commit: string): void;
  /** What CI says of a commit from now on. */
  report(commit: string, checks: CiCheck[]): void;
}

const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";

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

    it("opens a draft pull request from a pushed branch into the default branch", async () => {
      const { host, push } = factory();
      push("hum/SL-1", COMMIT);

      const number = await host.openPullRequest({
        branch: "hum/SL-1",
        title: "SL-1: Build a list",
        description: "Adds the list.",
        draft: true,
      });

      expect(await host.defaultBranch()).toBe("main");
      expect(await host.listPullRequests()).toMatchObject([
        { number, state: "draft", branch: "hum/SL-1", description: "Adds the list." },
      ]);
    });

    it("replaces a pull request's description", async () => {
      const { host, push } = factory();
      push("hum/SL-1", COMMIT);
      const number = await host.openPullRequest({
        branch: "hum/SL-1",
        title: "SL-1",
        description: "One.",
        draft: true,
      });

      await host.updateDescription(number, "Two.");

      expect(await host.listPullRequests()).toMatchObject([{ number, state: "draft", description: "Two." }]);
    });

    it("reports no CI for a commit nothing has reported on", async () => {
      const { host } = factory();

      expect(await host.ci(COMMIT)).toEqual({ state: "absent", checks: [] });
    });

    it("reports CI as running until every check has finished, then as failing when one failed", async () => {
      const { host, report } = factory();
      report(COMMIT, [
        { name: "lint", state: "failing", summary: "2 errors", url: "https://ci.example/lint" },
        { name: "test", state: "running" },
      ]);
      expect(await host.ci(COMMIT)).toMatchObject({ state: "running" });

      report(COMMIT, [
        { name: "lint", state: "failing", summary: "2 errors", url: "https://ci.example/lint" },
        { name: "test", state: "passing" },
      ]);

      expect(await host.ci(COMMIT)).toEqual({
        state: "failing",
        checks: [
          { name: "lint", state: "failing", summary: "2 errors", url: "https://ci.example/lint" },
          { name: "test", state: "passing" },
        ],
      });
    });

    it("reports CI as passing once every check has passed", async () => {
      const { host, report } = factory();
      report(COMMIT, [
        { name: "lint", state: "passing" },
        { name: "test", state: "passing" },
      ]);

      expect(await host.ci(COMMIT)).toMatchObject({ state: "passing" });
      expect(await host.ci("0000000000000000000000000000000000000000")).toMatchObject({ state: "absent" });
    });
  });
}

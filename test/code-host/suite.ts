// What every code host must do. Each implementation's test file calls `codeHostContract` with a
// factory, so the GitHub one and the one held in memory run exactly the same tests.

import { describe, expect, it } from "vitest";
import type { CiCheck, CodeHost } from "../../src/code-host/contract.js";

export interface CodeHostHarness {
  host: CodeHost;
  /** What people do to pull requests by hand. `open` returns the pull request's number. */
  open(opened: { author: string; description?: string; files?: string[]; draft?: boolean; branch?: string }): number;
  /** A comment someone writes on a pull request by hand. */
  comment(author: string, number: number, body: string): void | Promise<void>;
  merge(number: number, by: string): void;
  close(number: number): void;
  /** A branch someone pushed with git. */
  push(branch: string, commit: string): void;
  /** What CI says of a commit from now on. */
  report(commit: string, checks: CiCheck[]): void;
}

const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";
const NEXT_COMMIT = "9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b";
/** The account each harness's code host acts as. */
const HUM = "olive";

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
      const { host, open, merge } = factory();
      const number = open({ author: "olive", draft: true });

      const [draft] = await host.listPullRequests();
      expect(draft).toMatchObject({ state: "draft" });
      expect(draft?.readyAt).toBeUndefined();
      expect(draft?.mergedAt).toBeUndefined();

      await host.markReady(number);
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
      const number = open({ author: "olive" });

      const [pull] = await host.listPullRequests();
      expect(pull?.readyAt).toBe(pull?.openedAt);

      await host.markReady(number);
      expect(await host.listPullRequests()).toEqual([pull]);
    });

    it("says which commit a pull request's branch is on, and follows the branch as it is pushed", async () => {
      const { host, open, push, merge } = factory();
      push("hum/SL-1", COMMIT);
      const number = open({ author: "olive", branch: "hum/SL-1", draft: true });
      const other = open({ author: "olive" });

      const [first, second] = await host.listPullRequests();
      expect(first).toMatchObject({ number, commit: COMMIT });
      expect(second?.commit).toMatch(/^[0-9a-f]{7,64}$/);
      expect(second?.commit).not.toBe(COMMIT);

      push("hum/SL-1", NEXT_COMMIT);
      expect(await host.listPullRequests()).toMatchObject([{ number, commit: NEXT_COMMIT }, { number: other }]);

      merge(number, "colin");
      push("hum/SL-1", COMMIT);
      expect(await host.listPullRequests()).toMatchObject([{ number, commit: NEXT_COMMIT }, { number: other }]);
    });

    it("posts a comment on a pull request, and lists every comment oldest first with who wrote it", async () => {
      const { host, open, comment } = factory();
      const number = open({ author: "olive", draft: true });
      const quiet = open({ author: "olive" });

      await comment("mallory", number, "Looks fine to me.");
      await host.comment(number, "The review passes.");
      await comment("colin", number, "Thanks.");

      const comments = await host.listPullRequestComments(number);
      expect(comments.map(({ body }) => body)).toEqual(["Looks fine to me.", "The review passes.", "Thanks."]);
      expect(comments.map(({ author }) => author)).toEqual(["mallory", HUM, "colin"]);
      expect(await host.listPullRequestComments(quiet)).toEqual([]);
      expect(await host.listPullRequests()).toMatchObject([{ number, state: "draft" }, { number: quiet }]);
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
        { number, state: "draft", branch: "hum/SL-1", commit: COMMIT, description: "Adds the list." },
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

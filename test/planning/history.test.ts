import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Commit, piecesOf, readHistory } from "../../src/planning/history.js";
import { emptyFolder, git, lines, repository } from "./repository.js";

/** What each piece of work changed, newest first, as `path +added -removed`. */
const changed = (cwd: string) =>
  readHistory(cwd)?.pieces.map((piece) =>
    piece.changes.map((change) => {
      const from = change.from === undefined ? "" : `${change.from} > `;
      return `${change.created ? "new " : ""}${from}${change.path} +${change.added} -${change.removed}`;
    }),
  );

describe("reading a project's history", () => {
  it("takes a commit made straight on the branch for a piece of work, with its lines counted", () => {
    const cwd = repository((repo) => {
      repo.commit({ "a.txt": "one\ntwo\n" });
      repo.commit({ "a.txt": "one\n2\nthree\n", "b c.txt": "é\n" });
      repo.commit({ "a.txt": undefined });
    });

    expect(changed(cwd)).toEqual([["a.txt +0 -3"], ["a.txt +2 -1", "new b c.txt +1 -0"], ["new a.txt +2 -0"]]);
    expect(readHistory(cwd)).toMatchObject({ branch: "main", shallow: false, files: ["b c.txt"] });
  });

  it("takes a merge for one piece of work, with the commits it brought", () => {
    const cwd = repository((repo) => {
      repo.commit({ "a.txt": "one\n" });
      repo.merge((branch) => {
        branch.commit({ "a.txt": "one\ntwo\n" });
        branch.commit({ "a.txt": "one\ntwo\nthree\n" });
      });
    });

    expect(changed(cwd)).toEqual([["a.txt +2 -0"], ["new a.txt +1 -0"]]);
    expect(readHistory(cwd)?.pieces.map((piece) => piece.commits.length)).toEqual([2, 1]);
  });

  it("gives a commit that two merges lead to, to the one that brought it first", () => {
    const commit = (hash: string, ...parents: string[]): Commit => ({
      hash,
      parents,
      changes: [{ path: hash, created: false, added: 1, removed: 0 }],
    });
    // The second branch started from the first one, and merged main into itself on the way.
    const commits = [
      commit("merge-2", "merge-1", "second"),
      commit("second", "update"),
      commit("update", "first", "root"),
      commit("merge-1", "root", "first"),
      commit("first", "root"),
      commit("root"),
    ];
    const brought = piecesOf(commits, "merge-2").map((piece) => piece.commits.map((each) => each[0]?.path));

    expect(brought).toEqual([["second"], ["first"], ["root"]]);
  });

  it("follows a file that moved, and counts no line of one that isn't text", () => {
    const cwd = repository((repo) => {
      repo.commit({ "old.txt": lines("kept", 10), "image.png": "\0one" });
      repo.commit({ "new.txt": lines("kept", 11), "image.png": "\0two" }, { "old.txt": "new.txt" });
    });

    expect(changed(cwd)?.[0]).toEqual(["image.png +0 -0", "old.txt > new.txt +1 -0"]);
  });

  it("reads the default branch of origin rather than the work in progress on the checkout's own", () => {
    const origin = repository((repo) => repo.commit({ "a.txt": "one\n" }));
    const cwd = emptyFolder();
    git(cwd, "clone", "--quiet", origin, ".");
    git(cwd, "switch", "--quiet", "--create", "work");
    git(cwd, "-c", "user.name=t", "-c", "user.email=t@hum.invalid", "commit", "--quiet", "--allow-empty", "-m", "wip");

    expect(readHistory(cwd)).toMatchObject({ branch: "origin/main", pieces: [{}] });
  });

  it("says when a clone doesn't hold the whole history", () => {
    const origin = repository((repo) => {
      repo.commit({ "a.txt": "one\n" });
      repo.commit({ "a.txt": "two\n" });
    });
    const cwd = emptyFolder();
    git(cwd, "clone", "--quiet", "--depth", "1", `file://${origin}`, ".");

    expect(readHistory(cwd)).toMatchObject({ shallow: true, pieces: [{ changes: [{ created: true }] }] });
  });

  it("writes paths from the project's root when the project is a folder of its repository", () => {
    const cwd = repository((repo) => {
      repo.commit({ "apps/web/a.txt": "one\n", "apps/web/.gitattributes": "a.txt linguist-generated\n" });
      repo.commit({ "apps/api/b.txt": "one\n" });
      repo.commit({ "apps/web/a.txt": "one\ntwo\n", "apps/api/b.txt": "two\n" });
    });

    const web = join(cwd, "apps/web");
    expect(changed(web)).toEqual([["a.txt +1 -0"], [], ["new .gitattributes +1 -0", "new a.txt +1 -0"]]);
    expect(readHistory(web)).toMatchObject({
      files: [".gitattributes", "a.txt"],
      attributes: "a.txt linguist-generated\n",
    });
  });

  it("isn't changed by a person's own git settings", () => {
    const cwd = repository((repo) => {
      repo.commit({ "a.txt": lines("kept", 10) });
      repo.commit({}, { "a.txt": "b.txt" });
    });
    git(cwd, "config", "diff.renames", "false");
    git(cwd, "config", "color.ui", "always");
    git(cwd, "config", "log.showSignature", "true");

    expect(changed(cwd)?.[0]).toEqual(["a.txt > b.txt +0 -0"]);
  });

  it("finds nothing to read outside a repository, or in one without a commit", () => {
    const folder = emptyFolder();
    mkdirSync(join(folder, "hum"));
    expect(readHistory(folder)).toBeUndefined();
    expect(readHistory(repository())).toBeUndefined();
  });
});

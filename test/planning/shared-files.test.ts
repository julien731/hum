import { describe, expect, it } from "vitest";
import { type FileChange, type PieceOfWork, readHistory } from "../../src/planning/history.js";
import { suggestSharedFiles } from "../../src/planning/shared-files.js";
import { lines, recipeSite, repository } from "./repository.js";

function suggested(cwd: string) {
  const history = readHistory(cwd);
  if (history === undefined) throw new Error("the repository has no history");
  return suggestSharedFiles(history);
}

/** Pieces of work given newest first, one commit each, with `[added, removed]` for each file. */
function history(pieces: Array<Record<string, [number, number]>>, files = pieces.flatMap(Object.keys)) {
  return {
    files,
    attributes: undefined,
    pieces: pieces.map((piece): PieceOfWork => {
      const changes = Object.entries(piece).map(
        ([path, [added, removed]]): FileChange => ({ path, created: false, added, removed }),
      );
      return { changes, commits: [changes] };
    }),
  };
}
const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value);

describe("suggesting shared-file rules", () => {
  it("lists the file every piece of work appends to and the one each rewrites, and leaves the others out", () => {
    // The lockfile and the generated file changed as often, one file changed once, and each page is new.
    expect(suggested(recipeSite())).toEqual({
      pieces: 11,
      least: 3,
      more: 0,
      files: [
        { path: "src/routes.ts", rule: "add-only", pieces: 10, commits: 10, added: 10, removed: 0, additive: 10 },
        { path: "src/version.ts", rule: "serial", pieces: 10, commits: 10, added: 10, removed: 10, additive: 0 },
      ],
    });
  });

  it("says nothing of a history too short to tell", () => {
    const appended = { "routes.ts": [1, 0] as [number, number] };
    expect(suggestSharedFiles(history(times(9, appended)))).toMatchObject({ pieces: 9, files: [] });
    expect(suggestSharedFiles(history(times(10, appended))).files).toHaveLength(1);
  });

  it("doesn't count work that changed nothing of the project", () => {
    const pieces = [...times(9, { "routes.ts": [1, 0] as [number, number] }), ...times(5, {})];
    expect(suggestSharedFiles(history(pieces))).toMatchObject({ pieces: 9, files: [] });
  });

  it("ranks by pieces of work before commits: a merge is one, however many commits it brought", () => {
    const cwd = repository((repo) => {
      repo.commit({ "wide.txt": "0\n", "deep.txt": "0\n", "even.txt": "0\n" });
      for (let n = 1; n <= 3; n++) {
        repo.merge((branch) => {
          for (let part = 1; part <= 3; part++) branch.commit({ "deep.txt": lines(`deep ${n}.${part}`, 1) });
          branch.commit({ "even.txt": lines(`even ${n}`, 1) });
        });
      }
      for (let n = 1; n <= 6; n++) repo.commit({ "wide.txt": lines(`wide ${n}`, 1) });
    });

    expect(suggested(cwd).files.map(({ path, pieces, commits }) => [path, pieces, commits])).toEqual([
      ["wide.txt", 6, 6],
      ["deep.txt", 3, 9],
      ["even.txt", 3, 3],
    ]);
  });

  it("counts a file under the name it has today, and drops one that is gone", () => {
    const cwd = repository((repo) => {
      repo.commit({ "old.txt": lines("kept", 20), "gone.txt": "0\n" });
      for (let n = 1; n <= 5; n++) repo.commit({ "old.txt": lines("kept", 20 + n), "gone.txt": `${n}\n` });
      repo.commit({ "gone.txt": undefined }, { "old.txt": "new.txt" });
      for (let n = 6; n <= 9; n++) repo.commit({ "new.txt": lines("kept", 20 + n) });
    });

    expect(suggested(cwd).files).toEqual([
      { path: "new.txt", rule: "add-only", pieces: 10, commits: 10, added: 9, removed: 0, additive: 9 },
    ]);
  });

  it("isn't misled by one large addition among small edits", () => {
    const pieces = [...times(9, { "a.ts": [2, 2] as [number, number] }), { "a.ts": [900, 0] as [number, number] }];
    expect(suggestSharedFiles(history(pieces)).files[0]).toMatchObject({ rule: "serial", added: 918, additive: 1 });
  });

  it("takes a file whose lines git can't count for a serial one", () => {
    expect(suggestSharedFiles(history(times(10, { "logo.png": [0, 0] }))).files[0]).toMatchObject({ rule: "serial" });
  });

  it("allows a few removed lines in an add-only file, and no more", () => {
    const rule = (added: number, removed: number) =>
      suggestSharedFiles(history(times(10, { "a.ts": [added, removed] }))).files[0]?.rule;
    expect(rule(9, 1)).toBe("add-only");
    expect(rule(8, 1)).toBe("serial");
  });

  it("asks for one piece of work in fifty of a long history, and lists fifteen files at most", () => {
    const often = Object.fromEntries(times(17, 0).map((_, n) => [`often-${n}.ts`, [1, 0] as [number, number]]));
    const pieces = [...times(4, often), ...times(3, { "rare.ts": [1, 0] as [number, number] })];
    const all = suggestSharedFiles(history([...pieces, ...times(193, { "x.ts": [1, 0] as [number, number] })]));

    expect(all).toMatchObject({ pieces: 200, least: 4, more: 3 });
    expect(all.files).toHaveLength(15);
    expect(all.files.map((file) => file.path)).not.toContain("rare.ts");
  });

  it("leaves out specs and plans, and what the project marks as generated", () => {
    const change = { "hum/specs/list/plan.md": [1, 0], "api.json": [1, 0], "hum/config.yaml": [1, 0] } as Record<
      string,
      [number, number]
    >;
    const { files } = suggestSharedFiles({
      ...history(times(10, change)),
      attributes: "api.json linguist-generated\n",
    });
    expect(files.map((file) => file.path)).toEqual(["hum/config.yaml"]);
  });
});

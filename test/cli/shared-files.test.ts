import { describe, expect, it } from "vitest";
import { makeSharedFilesCommand } from "../../src/cli/shared-files.js";
import { bufferIo } from "../helpers.js";
import { emptyFolder, git, recipeSite, repository } from "../planning/repository.js";

async function sharedFiles(cwd: string, ...args: string[]) {
  const io = bufferIo();
  const code = await makeSharedFilesCommand(() => cwd).run(args, io);
  return { code, stdout: io.stdout, stderr: io.stderr };
}

describe("hum shared-files", () => {
  it("prints each file with its rule and the numbers behind it, and changes nothing", async () => {
    const cwd = recipeSite();
    const before = [
      git(cwd, "status", "--porcelain", "--ignored"),
      git(cwd, "for-each-ref"),
      git(cwd, "rev-parse", "HEAD"),
    ];

    expect(await sharedFiles(cwd)).toEqual({
      code: 0,
      stderr: "",
      stdout: `Read 11 pieces of work from main. A merge counts as one, and so does a commit made straight on the branch.

Files changed by 3 pieces of work or more, with the rule their changes suggest:

  src/routes.ts   add-only  10 pieces of work, 10 commits, +10 -0 lines, 10 of 10 nearly all additions
  src/version.ts  serial    10 pieces of work, 10 commits, +10 -10 lines, 0 of 10 nearly all additions

add-only: at least 90% of the lines changed were added, and so in at least half of the pieces of work. serial: any other file.
Lockfiles, generated files, snapshots, vendored code and hum/specs/ are left out. A plan only needs a rule for a file that several of its items will change.
`,
    });
    expect([
      git(cwd, "status", "--porcelain", "--ignored"),
      git(cwd, "for-each-ref"),
      git(cwd, "rev-parse", "HEAD"),
    ]).toEqual(before);
  });

  it("says when the history is too short, and when the clone is shallow", async () => {
    const origin = repository((repo) => {
      repo.commit({ "a.txt": "one\n" });
      repo.commit({ "a.txt": "two\n" });
    });
    expect(
      (await sharedFiles(origin)).stdout,
    ).toBe(`Read 2 pieces of work from main. A merge counts as one, and so does a commit made straight on the branch.

That is too few to say which files are shared: it takes 10.
`);

    const cwd = emptyFolder();
    git(cwd, "clone", "--quiet", "--depth", "1", `file://${origin}`, ".");
    const shallow = await sharedFiles(cwd);
    expect(shallow.stdout).toMatch(/^Read 1 piece of work from origin\/main\./);
    expect(shallow.stdout).toContain("This clone is shallow, so older work is missing");
  });

  it("says when no file is shared", async () => {
    const cwd = repository((repo) => {
      for (let n = 0; n < 10; n++) repo.commit({ [`page-${n}.txt`]: "one\n" });
    });
    const { code, stdout } = await sharedFiles(cwd);
    expect(code).toBe(0);
    expect(stdout).toContain("No file was changed by 3 pieces of work or more, so the history suggests no rule.");
  });

  it("exits 1 where there is no history, and 2 on wrong usage", async () => {
    const empty = emptyFolder();
    expect(await sharedFiles(empty)).toMatchObject({
      code: 1,
      stderr: expect.stringMatching(/^There is no git history/),
    });
    expect(await sharedFiles(empty, "--all")).toMatchObject({ code: 2, stderr: "Usage: hum shared-files\n" });
  });
});

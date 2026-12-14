// Opening a project (plan M2-1): hum/config.yaml must be the copy on the default branch of the
// repository `origin` names before anything is read from the control room. Against the in-memory GitHub.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE, NO_CONTROL_ROOM, openProject, type ProjectEnv } from "../../src/project/project.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { repoRoot } from "../helpers.js";

const fixture = join(repoRoot, "test/fixtures/valid");
const ORIGIN = "git@github.com:example-org/recipe-box.git";
const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});

/** A copy of the fixture project, a recipe box whose settings name example-org/recipe-box. */
function project(): string {
  const folder = mkdtempSync(join(tmpdir(), "hum-project-"));
  scratch.push(folder);
  cpSync(fixture, folder, { recursive: true });
  return folder;
}

const settings = (root: string) => readFileSync(join(root, CONFIG_FILE), "utf8");

function edit(root: string, change: (text: string) => string): void {
  writeFileSync(join(root, CONFIG_FILE), change(settings(root)));
}

/** The project's repository, administered by olive, with its settings merged as they are in `root`. */
function repository(root?: string, name = "example-org/recipe-box"): FakeGitHub {
  const github = new FakeGitHub({ repository: name, ownerKind: "organization", people: { olive: "admin" } });
  if (root) github.publish(CONFIG_FILE, settings(root), { author: "olive", mergedBy: "olive" });
  return github;
}

interface EnvOptions {
  origin?: string | undefined;
  prefix?: string;
  login?: string;
}

/** The machine as a test sets it up: `repositories` is all of GitHub. Records which repositories were asked for. */
function machine(root: string, repositories: FakeGitHub[], options: EnvOptions = {}) {
  const asked: string[] = [];
  const env: ProjectEnv = {
    cwd: () => root,
    prefix: () => options.prefix ?? "",
    origin: () => ("origin" in options ? options.origin : ORIGIN),
    async github(name) {
      asked.push(name);
      const found = repositories.find((candidate) => candidate.repository.toLowerCase() === name.toLowerCase());
      if (!found) throw new Error(`There is no repository ${name}.`);
      return found.as(options.login ?? "olive");
    },
  };
  return { env, asked };
}

async function refusal(env: ProjectEnv): Promise<string> {
  const opened = await openProject(env);
  if (opened.ok) throw new Error("The project was opened.");
  return opened.message;
}

const RULE =
  "Hum only uses the settings the default branch holds, so that a change to them takes effect once someone with write access has put it there";

describe("openProject", () => {
  it("opens the project when the settings match the default branch", async () => {
    const root = project();
    const github = repository(root);
    const { env, asked } = machine(root, [github]);

    const opened = await openProject(env);

    if (!opened.ok) throw new Error(opened.message);
    expect(opened.project).toMatchObject({
      root,
      repository: "example-org/recipe-box",
      controlRoom: { adapter: "github", repository: "example-org/recipe-box" },
      config: { trustedPeople: ["sam-cook"] },
    });
    // One client for the repository, which holds both the settings and the control room.
    expect(asked).toEqual(["example-org/recipe-box"]);
    // The settings first, then who Hum runs as.
    expect(github.calls[0]).toBe("olive publishedFile");
    expect(github.calls).toContain("olive viewer");
    expect(await opened.project.room.whoAmI()).toBe("olive");
    expect(github.writes).toBe(0);
  });

  describe("refuses settings that aren't on the default branch, before reading the control room", () => {
    it("when trust.allow gained a name on disk", async () => {
      const root = project();
      const github = repository(root);
      edit(root, (text) => text.replace("allow: [sam-cook]", "allow: [sam-cook, mallory]"));

      expect(await refusal(machine(root, [github]).env)).toBe(
        `hum/config.yaml differs from the version on main. ${RULE}: commit your change to main first, then run this again.\n`,
      );
      expect(github.calls).toEqual(["olive publishedFile"]);
    });

    it("when only a comment or a blank line changed", async () => {
      for (const change of [(text: string) => `# Edited.\n${text}`, (text: string) => `${text}\n`]) {
        const root = project();
        const github = repository(root);
        edit(root, change);

        expect(await refusal(machine(root, [github]).env)).toContain(
          "hum/config.yaml differs from the version on main.",
        );
        expect(github.calls).toEqual(["olive publishedFile"]);
      }
    });

    it("when the file isn't on the default branch yet", async () => {
      const root = project();
      const github = repository();

      expect(await refusal(machine(root, [github]).env)).toBe(
        `hum/config.yaml isn't on the default branch yet. ${RULE}: commit it to the default branch first, then run this again.\n`,
      );
      expect(github.calls).toEqual(["olive publishedFile"]);
    });

    it("when the file was deleted on disk", async () => {
      const root = project();
      const github = repository(root);
      rmSync(join(root, CONFIG_FILE));

      expect(await refusal(machine(root, [github]).env)).toBe(
        `hum/config.yaml differs from the version on main: this checkout doesn't have it. ${RULE}: restore it, or remove it from main first.\n`,
      );
      expect(github.calls).toEqual(["olive publishedFile"]);
    });
  });

  it("doesn't mind line endings that git changed on checkout", async () => {
    const root = project();
    const github = repository(root);
    edit(root, (text) => text.replace(/\n/g, "\r\n"));

    expect((await openProject(machine(root, [github]).env)).ok).toBe(true);
  });

  it("takes settings pushed to the default branch without a pull request", async () => {
    const root = project();
    const github = repository();
    github.publish(CONFIG_FILE, settings(root), { author: "olive" });

    expect((await openProject(machine(root, [github]).env)).ok).toBe(true);
  });

  it("says no control room is set up when neither side has the file", async () => {
    const root = project();
    rmSync(join(root, CONFIG_FILE));
    const github = repository();

    expect(await refusal(machine(root, [github]).env)).toBe(NO_CONTROL_ROOM);
    expect(github.calls).toEqual(["olive publishedFile"]);
  });

  it("says no control room is set up when the settings name none", async () => {
    const root = project();
    writeFileSync(join(root, CONFIG_FILE), "trust:\n  allow: [sam-cook]\n");
    const github = repository(root);

    expect(await refusal(machine(root, [github]).env)).toBe(NO_CONTROL_ROOM);
    expect(github.calls).toEqual(["olive publishedFile"]);
  });

  it("reads the copy where the project sits in its repository", async () => {
    const root = project();
    const github = repository();
    // A copy at the repository's root is another project's, even when it's the same.
    github.publish(CONFIG_FILE, settings(root), { author: "olive", mergedBy: "olive" });
    const { env } = machine(root, [github], { prefix: "apps/recipes/" });
    expect(await refusal(env)).toContain("hum/config.yaml isn't on the default branch yet.");

    github.publish(`apps/recipes/${CONFIG_FILE}`, settings(root), { author: "olive", mergedBy: "olive" });
    const opened = await openProject(env);
    expect(opened.ok).toBe(true);
    // The project's other files are read from the same place.
    github.publish("apps/recipes/hum/specs/shopping-list/plan.md", "the plan", { author: "olive", mergedBy: "olive" });
    if (opened.ok) expect((await opened.project.published("hum/specs/shopping-list/plan.md"))?.text).toBe("the plan");
  });

  describe("reads the copy from the repository `origin` names", () => {
    it("refuses a checkout with no origin, without asking GitHub", async () => {
      const root = project();
      const github = repository(root);
      const { env, asked } = machine(root, [github], { origin: undefined });

      expect(await refusal(env)).toBe(
        "Hum compares hum/config.yaml with the copy on the default branch of the repository `origin` names, and this checkout has no `origin` remote. Run this from a clone of the project's GitHub repository.\n",
      );
      expect(asked).toEqual([]);
    });

    it("refuses an origin that isn't on GitHub, without showing its URL", async () => {
      const root = project();
      const github = repository(root);
      const { env, asked } = machine(root, [github], {
        origin: "https://olive:secret-token@gitlab.com/example-org/recipe-box.git",
      });

      const message = await refusal(env);
      expect(message).toContain("and `origin` isn't a repository on github.com.");
      expect(message).not.toContain("secret-token");
      expect(asked).toEqual([]);
    });

    it("refuses a file on disk that names another repository than origin", async () => {
      const root = project();
      const github = repository(root);
      edit(root, (text) => text.replace("repository: example-org/recipe-box", "repository: mallory/recipe-box"));
      // The repository the edited file names holds the edited file, so a check made there would pass.
      const elsewhere = repository(root, "mallory/recipe-box");
      const { env, asked } = machine(root, [github, elsewhere]);

      expect(await refusal(env)).toContain("hum/config.yaml differs from the version on main.");
      expect(asked).toEqual(["example-org/recipe-box"]);
      expect(elsewhere.calls).toEqual([]);
    });

    it("keeps reading the project's files from origin when the control room is another repository", async () => {
      const root = project();
      edit(root, (text) => text.replace("repository: example-org/recipe-box", "repository: example-org/tracker"));
      const code = repository(root);
      const tracker = repository(undefined, "example-org/tracker");
      const { env, asked } = machine(root, [code, tracker]);

      const opened = await openProject(env);

      if (!opened.ok) throw new Error(opened.message);
      expect(asked).toEqual(["example-org/recipe-box", "example-org/tracker"]);
      expect(opened.project.repository).toBe("example-org/recipe-box");
      expect(tracker.calls).not.toContain("olive publishedFile");
      await opened.project.published("hum/specs/shopping-list/plan.md");
      expect(code.calls.filter((call) => call === "olive publishedFile")).toHaveLength(2);
      expect(tracker.calls.filter((call) => call === "olive publishedFile")).toHaveLength(0);
    });
  });

  it("refuses invalid settings without asking GitHub", async () => {
    const root = project();
    writeFileSync(join(root, CONFIG_FILE), "control_room:\n  adapter: trello\n");
    const { env, asked } = machine(root, [repository()]);

    const message = await refusal(env);
    expect(message).toMatch(/^hum\/config\.yaml:\d+: /);
    expect(message).toContain("\nFix this problem first.\n");
    expect(asked).toEqual([]);
  });

  it("needs a hum/ folder", async () => {
    const root = mkdtempSync(join(tmpdir(), "hum-project-empty-"));
    scratch.push(root);
    mkdirSync(join(root, "src"));

    expect(await refusal(machine(root, []).env)).toBe(
      "There is no hum/ folder here. Run this from your project's root.\n",
    );
  });

  it("stops when the account it runs as isn't trusted, after the settings check", async () => {
    const root = project();
    const github = repository(root);

    await expect(openProject(machine(root, [github], { login: "mallory" }).env)).rejects.toThrow(
      "Hum is acting as mallory, which this project doesn't trust",
    );
    expect(github.writes).toBe(0);
  });
});

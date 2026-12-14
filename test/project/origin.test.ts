// Which GitHub repository a checkout's `origin` names (plan M2-1, AC-6).

import { describe, expect, it } from "vitest";
import { githubRepository } from "../../src/project/origin.js";

describe("githubRepository", () => {
  it("reads every way git writes a GitHub remote", () => {
    for (const remote of [
      "https://github.com/example-org/recipe-box.git",
      "https://github.com/example-org/recipe-box",
      "https://github.com/example-org/recipe-box/",
      "https://x-access-token:abc123@github.com/example-org/recipe-box.git",
      "http://github.com/example-org/recipe-box.git",
      "git@github.com:example-org/recipe-box.git",
      "github.com:example-org/recipe-box",
      "ssh://git@github.com/example-org/recipe-box.git",
      "ssh://git@ssh.github.com:443/example-org/recipe-box.git",
      "git://github.com/example-org/recipe-box.git",
      "  https://GitHub.com/example-org/recipe-box.git\n",
    ]) {
      expect(githubRepository(remote), remote).toBe("example-org/recipe-box");
    }
  });

  it("keeps dots and dashes in names", () => {
    expect(githubRepository("git@github.com:my.org/my-repo.js.git")).toBe("my.org/my-repo.js");
  });

  it("refuses anything that isn't a repository on github.com", () => {
    for (const remote of [
      "",
      "https://gitlab.com/example-org/recipe-box.git",
      "git@gitlab.com:example-org/recipe-box.git",
      "https://github.com.evil.example/example-org/recipe-box.git",
      "https://evil.example/github.com/example-org/recipe-box.git",
      "https://github.com/example-org",
      "https://github.com/example-org/recipe-box/tree/main",
      "https://github.com/example-org/..",
      "file:///home/olive/recipe-box.git",
      "/home/olive/recipe-box.git",
      "../recipe-box",
      "C:\\code\\recipe-box",
    ]) {
      expect(githubRepository(remote), remote).toBeUndefined();
    }
  });
});

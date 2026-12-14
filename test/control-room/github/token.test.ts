// Where the GitHub token comes from (plan M1-4, AC-4).

import { describe, expect, it } from "vitest";
import { findToken } from "../../../src/control-room/github/token.js";

function sources(env: Record<string, string | undefined>, gh: string | undefined) {
  let asked = 0;
  return {
    env,
    gh: async () => {
      asked++;
      return gh;
    },
    asked: () => asked,
  };
}

describe("findToken", () => {
  it("takes GITHUB_TOKEN first, without asking the GitHub CLI", async () => {
    const from = sources({ GITHUB_TOKEN: " from-env\n" }, "from-gh");
    expect(await findToken(from)).toBe("from-env");
    expect(from.asked()).toBe(0);
  });

  it.each<[string, Record<string, string | undefined>]>([
    ["unset", {}],
    ["empty", { GITHUB_TOKEN: "" }],
    ["blank", { GITHUB_TOKEN: "  " }],
  ])("asks the GitHub CLI when GITHUB_TOKEN is %s", async (_, env) => {
    const from = sources(env, "from-gh");
    expect(await findToken(from)).toBe("from-gh");
    expect(from.asked()).toBe(1);
  });

  it("says how to provide a token when there is none", async () => {
    await expect(findToken(sources({}, undefined))).rejects.toThrow(
      "Hum needs a GitHub token. Set GITHUB_TOKEN, or log in with `gh auth login`.",
    );
  });
});

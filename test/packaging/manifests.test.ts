import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pluginRoot, repoRoot } from "../helpers.js";

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

const marketplace = read(join(repoRoot, ".claude-plugin/marketplace.json"));
const pluginManifest = read(join(pluginRoot, ".claude-plugin/plugin.json"));
const npmManifest = read(join(pluginRoot, "package.json"));
const workspaceManifest = read(join(repoRoot, "package.json"));

describe("plugin manifests", () => {
  it("the marketplace lists one plugin, named like the plugin manifest", () => {
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0].name).toBe(pluginManifest.name);
    expect(pluginManifest.name).toBe("hum");
  });

  it("the marketplace installs plugin/ from the release branch with git-subdir (TD-2, TD-5)", () => {
    expect(marketplace.plugins[0].source).toEqual({
      source: "git-subdir",
      url: "https://github.com/julien731/hum.git",
      path: "plugin",
      ref: "release",
    });
  });

  it("the plugin manifest and the npm package carry the same version", () => {
    expect(pluginManifest.version).toBe(npmManifest.version);
  });

  it("main carries the development version; real versions only exist on the release branch", () => {
    expect(npmManifest.version).toBe("0.0.0-dev");
  });

  it("the npm package exposes the CLI and the OpenCode entry file", () => {
    expect(npmManifest.name).toBe("@julien731/hum");
    expect(npmManifest.bin).toEqual({ hum: "scripts/hum.js" });
    expect(npmManifest.exports).toEqual({ "./server": "./opencode/server.js" });
    expect(npmManifest.type).toBe("module");
    expect(npmManifest.dependencies ?? {}).toEqual({});
  });

  it("both package.json files require the same Node.js version as the CLI", async () => {
    const { MIN_NODE_MAJOR } = await import("../../src/version.js");
    expect(npmManifest.engines.node).toBe(`>=${MIN_NODE_MAJOR}`);
    expect(workspaceManifest.engines.node).toBe(`>=${MIN_NODE_MAJOR}`);
  });

  it("there are no Codex-specific manifests that would replace the shared ones (TD-2)", async () => {
    const { existsSync } = await import("node:fs");
    expect(existsSync(join(pluginRoot, ".codex-plugin"))).toBe(false);
    expect(existsSync(join(repoRoot, ".agents/plugins/marketplace.json"))).toBe(false);
  });
});

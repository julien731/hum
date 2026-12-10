import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Command } from "../../src/cli/io.js";
import { EXIT_USAGE, main } from "../../src/cli/main.js";
import { bufferIo, pluginRoot } from "../helpers.js";

const manifestVersion = JSON.parse(readFileSync(join(pluginRoot, "package.json"), "utf8")).version as string;

function fakeCommand(exitCode = 0): Command & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    name: "fake",
    summary: "A fake command",
    calls,
    async run(args, io) {
      calls.push(args);
      io.out("ran\n");
      return exitCode;
    },
  };
}

describe("hum CLI", () => {
  it.each([[[]], [["--help"]], [["-h"]], [["help"]]])("prints help for %j", async (argv) => {
    const io = bufferIo();
    expect(await main(argv, [fakeCommand()], io)).toBe(0);
    expect(io.stdout).toContain("Usage: hum <command>");
    expect(io.stdout).toMatch(/fake\s+A fake command/);
  });

  it.each([[["--version"]], [["-v"]]])("prints the version from plugin/package.json for %j", async (argv) => {
    const io = bufferIo();
    expect(await main(argv, [], io)).toBe(0);
    expect(io.stdout).toBe(`${manifestVersion}\n`);
  });

  it("runs a command with its arguments and returns its exit code", async () => {
    const command = fakeCommand(3);
    const io = bufferIo();
    expect(await main(["fake", "a", "--b"], [command], io)).toBe(3);
    expect(command.calls).toEqual([["a", "--b"]]);
    expect(io.stdout).toBe("ran\n");
  });

  it("refuses an unknown command with a hint", async () => {
    const io = bufferIo();
    expect(await main(["nope"], [fakeCommand()], io)).toBe(EXIT_USAGE);
    expect(io.stderr).toBe('Unknown command "nope". Run `hum --help` to see the commands.\n');
    expect(io.stdout).toBe("");
  });

  it("refuses an unknown option", async () => {
    const io = bufferIo();
    expect(await main(["--nope"], [fakeCommand()], io)).toBe(EXIT_USAGE);
    expect(io.stderr).toContain('Unknown option "--nope"');
  });
});

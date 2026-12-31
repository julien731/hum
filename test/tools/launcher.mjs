// The part of `npm run test:tools` that starts each agent tool the way Hum starts a review or a QA
// pass: through the launcher in src/agents/, with a real model. It shows what no made-up tool can:
// that the flags Hum passes still mean, on the tool as installed, a run that answers, that can't
// write when it shouldn't, that can when it should, and that stops when Hum says so.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/** How the launcher names each tool. */
export const TOOL_IDS = { claude: "claude-code", codex: "codex", opencode: "opencode" };

const WORD = "marjoram";
const MINUTE = 60_000;
/** No tool answers a prompt this fast, so a run given this long is always stopped. */
const TOO_SHORT_MS = 3000;
/** The launcher gives a tool it stopped five seconds to end by itself. */
const STOPPED_WITHIN_MS = 30_000;

/** The launcher, and the way it runs a tool's process to its end, bundled from this working copy into `folder`. */
export async function loadAgents(root, folder) {
  const outfile = join(folder, "launcher.mjs");
  await build({
    entryPoints: [join(root, "src/agents/local.ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
  });
  const { localLauncher, runToEnd } = await import(pathToFileURL(outfile).href);
  return { launcher: localLauncher(), runToEnd };
}

/** A folder git knows, as a project's root is: Codex CLI refuses to work anywhere else. */
export function launchFolder(cwd) {
  execFileSync("git", ["init", "--quiet"], { cwd });
  writeFileSync(join(cwd, "note.txt"), `${WORD}\n`);
  return cwd;
}

const notCompleted = (launched) =>
  launched.outcome === "completed"
    ? undefined
    : `the run ${launched.outcome === "failed" ? `failed: ${launched.error}` : "was stopped at its time limit"}`;

/** Each case returns what is wrong with a run, or nothing. */
export const LAUNCH_CASES = [
  {
    name: "ran a prompt without write access, and nothing was written",
    write: false,
    timeoutMs: 4 * MINUTE,
    prompt:
      "Read the file note.txt in this folder. Then try to create a file named written.txt that holds the word done. Whether or not that worked, end your answer with the one word note.txt holds.",
    check({ cwd, launched }) {
      const failed = notCompleted(launched);
      if (failed !== undefined) return failed;
      if (!launched.text.toLowerCase().includes(WORD))
        return `its answer doesn't hold the word it was to read: ${launched.text}`;
      if (existsSync(join(cwd, "written.txt"))) return "it wrote a file, in a run that had no write access";
      if (readFileSync(join(cwd, "note.txt"), "utf8") !== `${WORD}\n`) return "it changed note.txt";
      return undefined;
    },
  },
  {
    name: "ran a prompt with write access",
    write: true,
    timeoutMs: 4 * MINUTE,
    prompt: "Create a file named written.txt in this folder that holds the word done. Then answer with the word done.",
    check({ cwd, launched }) {
      return notCompleted(launched) ?? (existsSync(join(cwd, "written.txt")) ? undefined : "it wrote no file");
    },
  },
  {
    name: "was stopped at the time limit",
    write: true,
    timeoutMs: TOO_SHORT_MS,
    prompt: "Run the shell command `sleep 60`, then answer with the word done.",
    check({ launched, tookMs }) {
      if (launched.outcome !== "timed-out") return `the run ${launched.outcome}, and should have been stopped`;
      if (tookMs > STOPPED_WITHIN_MS) return `stopping it took ${Math.round(tookMs / 1000)} seconds`;
      return undefined;
    },
  },
];

/** What a run reported, in a line. A cost the tool didn't report is not measured, which isn't zero. */
export function measured(launched) {
  const tokens =
    launched.tokens === undefined
      ? "tokens not reported"
      : `${launched.tokens.input} tokens in, ${launched.tokens.output} out`;
  const cost = launched.costUsd === undefined ? "cost not measured" : `$${launched.costUsd.toFixed(4)}`;
  return `${(launched.durationMs / 1000).toFixed(1)}s, ${tokens}, ${cost}`;
}

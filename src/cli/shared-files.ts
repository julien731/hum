import { readHistory } from "../planning/history.js";
import {
  FEWEST_PIECES,
  NEARLY_ALL,
  type SharedFile,
  type Suggestions,
  suggestSharedFiles,
} from "../planning/shared-files.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pieces = (n: number) => count(n, "piece of work", "pieces of work");

function numbers(file: SharedFile): string {
  const lines = `+${file.added} -${file.removed} lines`;
  return `${pieces(file.pieces)}, ${count(file.commits, "commit")}, ${lines}, ${file.additive} of ${file.pieces} nearly all additions`;
}

export function renderSuggestions(branch: string, shallow: boolean, suggested: Suggestions): string {
  const lines = [
    `Read ${pieces(suggested.pieces)} from ${branch}. A merge counts as one, and so does a commit made straight on the branch.`,
  ];
  if (shallow) lines.push("This clone is shallow, so older work is missing: `git fetch --unshallow` brings it.");
  lines.push("");
  if (suggested.pieces < FEWEST_PIECES) {
    lines.push(`That is too few to say which files are shared: it takes ${FEWEST_PIECES}.`);
  } else if (suggested.files.length === 0) {
    lines.push(`No file was changed by ${pieces(suggested.least)} or more, so the history suggests no rule.`);
  } else {
    const width = Math.max(...suggested.files.map((file) => file.path.length));
    lines.push(
      `Files changed by ${pieces(suggested.least)} or more, with the rule their changes suggest:`,
      "",
      ...suggested.files.map((file) => `  ${file.path.padEnd(width)}  ${file.rule.padEnd(8)}  ${numbers(file)}`),
      ...(suggested.more > 0 ? [`  and ${count(suggested.more, "more file")}`] : []),
      "",
      `add-only: at least ${NEARLY_ALL * 100}% of the lines changed were added, and so in at least half of the pieces of work. serial: any other file.`,
      "Lockfiles, generated files, snapshots, vendored code and hum/specs/ are left out. A plan only needs a rule for a file that several of its items will change.",
    );
  }
  return `${lines.join("\n")}\n`;
}

export function makeSharedFilesCommand(cwd: () => string): Command {
  return {
    name: "shared-files",
    summary: "Suggest a plan's shared-file rules from the git history",
    async run(args, io) {
      if (args.length > 0) {
        io.err("Usage: hum shared-files\n");
        return EXIT_USAGE;
      }
      const history = readHistory(cwd());
      if (history === undefined) {
        io.err(
          "There is no git history to read here. Run this from your project's root, in a repository with a commit.\n",
        );
        return 1;
      }
      io.out(renderSuggestions(history.branch, history.shallow, suggestSharedFiles(history)));
      return 0;
    },
  };
}

export const sharedFilesCommand = makeSharedFilesCommand(() => process.cwd());

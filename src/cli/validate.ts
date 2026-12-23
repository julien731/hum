import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { formatDiagnostic } from "../formats/diagnostics.js";
import { validatePath } from "../formats/project.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

export function makeValidateCommand(cwd: () => string): Command {
  return {
    name: "validate",
    summary: "Check specs, plans and hum/config.yaml (default: the hum/ folder)",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
    async run(args, io) {
      if (args.length > 1 || args[0]?.startsWith("-")) {
        io.err("Usage: hum validate [path]\n");
        return EXIT_USAGE;
      }
      const target = args[0] ?? "hum";
      if (!existsSync(resolve(cwd(), target))) {
        io.err(
          args[0] === undefined
            ? "There is no hum/ folder here. Run this from your project's root, or pass a path.\n"
            : `No such file or folder: ${target}\n`,
        );
        return EXIT_USAGE;
      }
      const { files, diagnostics } = validatePath(target, cwd());
      for (const diagnostic of diagnostics) io.out(`${formatDiagnostic(diagnostic)}\n`);
      const checked = `${files.length} file${files.length === 1 ? "" : "s"}`;
      if (diagnostics.length === 0) {
        io.out(`Checked ${checked}: no problems found.\n`);
        return 0;
      }
      const count = `${diagnostics.length} problem${diagnostics.length === 1 ? "" : "s"}`;
      io.out(`\n${count} in ${checked}.\n`);
      return 1;
    },
  };
}

export const validateCommand = makeValidateCommand(() => process.cwd());

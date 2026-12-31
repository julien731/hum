import { readMetrics } from "../metrics/read.js";
import { renderMetrics } from "../metrics/render.js";
import { openProject } from "../project/project.js";
import { localRunEnv, type RunEnv } from "../runs/env.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

export function makeMetricsCommand(env: Pick<RunEnv, "cwd" | "prefix" | "origin" | "github" | "now">): Command {
  return {
    name: "metrics",
    summary: "Show what each item took, and each pairing of tool and model, with what happened after the merge",
    async run(args, io) {
      const features = args.filter((arg) => arg !== "--json");
      if (features.some((arg) => arg.startsWith("-"))) {
        io.err("Usage: hum metrics [<feature>...] [--json]\n");
        return EXIT_USAGE;
      }
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      const read = await readMetrics(opened.project, env.now(), features);
      if (!read.ok) {
        io.err(`${read.message}\n`);
        return 1;
      }
      if (args.includes("--json")) io.out(`${JSON.stringify(read.metrics, null, 2)}\n`);
      else if (read.metrics.features.length === 0) {
        io.out("The control room holds no feature yet. `hum sync` creates one for each approved plan.\n");
      } else io.out(renderMetrics(read.metrics));
      return 0;
    },
  };
}

export const metricsCommand = makeMetricsCommand(localRunEnv());

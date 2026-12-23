import { openProject } from "../project/project.js";
import { itemOfBranch } from "../runs/cache.js";
import { localRunEnv, type RunEnv } from "../runs/env.js";
import { readBudget } from "../runs/item.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";
import { isItemId } from "./options.js";

export function makeBudgetCommand(env: RunEnv): Command {
  return {
    name: "budget",
    summary: "Show the time, rounds, cycles and spending an item has used against its limits",
    async run(args, io) {
      const [given, ...more] = args;
      const id = given ?? itemOfBranch(env.workspace().branch());
      if (more.length > 0 || (given !== undefined && !isItemId(given))) {
        io.err("Usage: hum budget [ID]\n");
        return EXIT_USAGE;
      }
      if (id === undefined) {
        io.err("This checkout isn't on an item's branch. Name the item: hum budget <ID>\n");
        return EXIT_USAGE;
      }
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      const result = await readBudget(opened.project, env, id);
      io.err(result.err);
      if (result.budget !== undefined) io.out(`${result.budget}\n`);
      return result.ok ? 0 : 1;
    },
  };
}

export const budgetCommand = makeBudgetCommand(localRunEnv());

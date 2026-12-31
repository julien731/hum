import { budgetCommand } from "./budget.js";
import { doctorCommand } from "./doctor.js";
import { hookCommand } from "./hook.js";
import type { Command } from "./io.js";
import { itemCommand } from "./item.js";
import { metricsCommand } from "./metrics.js";
import { nextCommand } from "./next.js";
import { reportCommand } from "./report.js";
import { sharedFilesCommand } from "./shared-files.js";
import { syncCommand } from "./sync.js";
import { validateCommand } from "./validate.js";

export const commands: readonly Command[] = [
  doctorCommand,
  validateCommand,
  syncCommand,
  nextCommand,
  itemCommand,
  budgetCommand,
  metricsCommand,
  reportCommand,
  sharedFilesCommand,
  hookCommand,
];

// The command registry. Each command is added here on its own line (add-only shared file).

import { doctorCommand } from "./doctor.js";
import type { Command } from "./io.js";
import { syncCommand } from "./sync.js";
import { validateCommand } from "./validate.js";

export const commands: readonly Command[] = [doctorCommand, validateCommand, syncCommand];

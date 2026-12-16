import { doctorCommand } from "./doctor.js";
import type { Command } from "./io.js";
import { nextCommand } from "./next.js";
import { syncCommand } from "./sync.js";
import { validateCommand } from "./validate.js";

export const commands: readonly Command[] = [doctorCommand, validateCommand, syncCommand, nextCommand];

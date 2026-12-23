import { REPORT_KINDS, type ReportKind } from "../model/records.js";
import { openProject } from "../project/project.js";
import { localRunEnv, type RunEnv } from "../runs/env.js";
import { fileReport } from "../runs/report.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";
import { isItemId, readOptions } from "./options.js";

const USAGE = [
  'Usage: hum report <kind> --title "<title>" --description "<what and where>" [--found-in <ID>] [--item <ID>]',
  "",
  "Kinds:",
  "  follow-up  Work outside the item being built: a bug that was already there, a missing case",
  "  problem    A problem with Hum itself: a command that fails, guidance that turned out wrong",
  "  defect     A defect in an item that was accepted. Name that item with --item",
  "",
  "--found-in is the item whose work uncovered it: by default, the item of the current branch.",
  "",
].join("\n");

export function makeReportCommand(env: RunEnv): Command {
  return {
    name: "report",
    summary: "File work found outside an item, a problem with Hum, or a defect in an accepted item",
    async run(args, io) {
      const options = readOptions(args, ["title", "description", "found-in", "item"]);
      const [kind, ...more] = options?.positionals ?? [];
      const title = options?.values.title?.trim();
      const description = options?.values.description?.trim();
      const foundIn = options?.values["found-in"];
      const defectIn = options?.values.item;
      const valid =
        (REPORT_KINDS as readonly string[]).includes(kind ?? "") &&
        more.length === 0 &&
        title &&
        description &&
        (foundIn === undefined || isItemId(foundIn)) &&
        (kind === "defect" ? isItemId(defectIn) : defectIn === undefined);
      if (!valid) {
        io.err(USAGE);
        return EXIT_USAGE;
      }
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      const result = await fileReport(opened.project, env, {
        kind: kind as ReportKind,
        title,
        description,
        foundIn,
        defectIn,
      });
      io.out(result.out);
      io.err(result.err);
      return result.ok ? 0 : 1;
    },
  };
}

export const reportCommand = makeReportCommand(localRunEnv());

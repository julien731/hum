// Filing what an agent or a person finds outside an item: a follow-up, a problem with Hum itself, or
// a defect in an item that was accepted (M2/TD-15).

import { isFeature, runReportsOf } from "../control-room/contract.js";
import { DiscoveredWorkSchema, type ReportKind } from "../model/records.js";
import type { Project } from "../project/project.js";
import { readTrusted } from "../trust/trust.js";
import { itemOfBranch } from "./cache.js";
import type { RunEnv } from "./env.js";
import type { StepResult } from "./item.js";
import { isUnderWay } from "./record.js";

export interface ReportInput {
  kind: ReportKind;
  title: string;
  description: string;
  /** The item whose work uncovered it. By default the item of the branch the checkout is on. */
  foundIn?: string | undefined;
  /** For a defect: the accepted item it is in. */
  defectIn?: string | undefined;
}

const KIND_WORDS: Record<ReportKind, string> = {
  "follow-up": "a follow-up",
  problem: "a problem with Hum",
  defect: "a defect",
};

/** The run building an item, as the control room records it. */
async function runBuilding(project: Project, item: string): Promise<string | undefined> {
  const { records } = await readTrusted(project.room, project.config.trustedPeople);
  return runReportsOf(records.filter(isFeature))
    .filter(({ run }) => isUnderWay(run, item))
    .at(-1)?.run.id;
}

export async function fileReport(project: Project, env: RunEnv, input: ReportInput): Promise<StepResult> {
  const foundIn = input.foundIn ?? itemOfBranch(env.workspace().branch());
  const run = foundIn === undefined ? undefined : await runBuilding(project, foundIn);
  const work = DiscoveredWorkSchema.safeParse({
    kind: input.kind,
    title: input.title,
    description: input.description,
    ...(foundIn === undefined ? {} : { foundIn }),
    ...(input.defectIn === undefined ? {} : { defectIn: input.defectIn }),
    filedBy: run ?? (await project.room.whoAmI()),
  });
  if (!work.success) {
    const problems = work.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
    return { ok: false, out: "", err: `The report wasn't filed:\n${problems.join("\n")}\n`, budget: undefined };
  }
  const ref = await project.room.fileDiscoveredWork(work.data);
  return {
    ok: true,
    out: `Filed ${KIND_WORDS[input.kind]} as record ${ref} in ${project.controlRoom.repository}. It is a candidate: a person plans it through a pull request on a plan, or dismisses it.\n`,
    err: "",
    budget: undefined,
  };
}

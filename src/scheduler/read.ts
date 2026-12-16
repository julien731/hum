import { currentPullRequest, readItemPullRequests } from "../code-host/items.js";
import { type LeftOutPlan, readApprovedPlans } from "../project/plans.js";
import type { Project } from "../project/project.js";
import { readTrusted, trustPolicy } from "../trust/trust.js";
import { type ItemPullRequest, type Schedule, schedule } from "./schedule.js";

export interface Next extends Schedule {
  /** How many approved plans the answer covers. */
  plans: number;
  /** Plans that don't count, each with why. */
  leftOut: LeftOutPlan[];
  /** How much was left out because it came from people the project doesn't trust. Counts only. */
  ignored: { records: number; labels: number; comments: number; pullRequests: number };
}

/** Gathers the facts and works out what comes next. Reads only. */
export async function readNext(project: Project): Promise<Next> {
  const { approved, leftOut } = await readApprovedPlans(project);
  const { trustedPeople } = project.config;
  const pulls = await readItemPullRequests(project.codeHost, trustPolicy(project.room, trustedPeople));
  const state = await readTrusted(project.room, trustedPeople);

  const pullRequests = new Map<string, ItemPullRequest>();
  for (const { plan } of approved) {
    for (const item of plan.items) {
      const pull = currentPullRequest(pulls.byItem.get(item.id) ?? []);
      if (!pull) continue;
      // The code host names files from the repository's root, and footprints from the project's. A
      // file outside the project is one no footprint can name.
      const changed = pull.state === "merged" ? [] : await project.codeHost.changedFiles(pull.number);
      const files = changed
        .filter((file) => file.startsWith(project.prefix))
        .map((file) => file.slice(project.prefix.length));
      pullRequests.set(item.id, { number: pull.number, state: pull.state, files });
    }
  }
  return {
    ...schedule({ features: approved, state, pullRequests }),
    plans: approved.length,
    leftOut,
    ignored: { ...state.ignored, pullRequests: pulls.ignored },
  };
}

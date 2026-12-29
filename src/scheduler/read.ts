import { currentPullRequest, readItemPullRequests } from "../code-host/items.js";
import { type ApprovedPlan, type LeftOutPlan, readApprovedPlans } from "../project/plans.js";
import type { Project } from "../project/project.js";
import { readTrusted, type TrustedState, trustPolicy } from "../trust/trust.js";
import { type ItemPullRequest, type Schedule, schedule } from "./schedule.js";

export interface Next extends Schedule {
  /** How many approved plans the answer covers. */
  plans: number;
  /** Plans that don't count, each with why. */
  leftOut: LeftOutPlan[];
  /** How much was left out because it came from people the project doesn't trust. Counts only. */
  ignored: { records: number; labels: number; comments: number; pullRequests: number };
}

/** The pull request that says where an item stands, with what the item's own steps read from it. */
export interface CurrentPullRequest extends ItemPullRequest {
  /** The branch it comes from. */
  branch: string;
  /** The commit that branch is on. */
  commit: string;
  description: string;
}

/** What comes next, with the facts it was worked out from. */
export interface Work {
  next: Next;
  features: ApprovedPlan[];
  state: TrustedState;
  /** By item ID: the pull request that says where each item stands. */
  pullRequests: ReadonlyMap<string, CurrentPullRequest>;
}

/** Gathers the facts and works out what comes next. Reads only. */
export async function readWork(project: Project): Promise<Work> {
  const { approved, leftOut } = await readApprovedPlans(project);
  const { trustedPeople } = project.config;
  const pulls = await readItemPullRequests(project.codeHost, trustPolicy(project.room, trustedPeople));
  const state = await readTrusted(project.room, trustedPeople);

  const pullRequests = new Map<string, CurrentPullRequest>();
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
      pullRequests.set(item.id, {
        number: pull.number,
        state: pull.state,
        files,
        branch: pull.branch,
        commit: pull.commit,
        description: pull.description,
      });
    }
  }
  const next = {
    ...schedule({ features: approved, state, pullRequests }),
    plans: approved.length,
    leftOut,
    ignored: { ...state.ignored, pullRequests: pulls.ignored },
  };
  return { next, features: approved, state, pullRequests };
}

export async function readNext(project: Project): Promise<Next> {
  return (await readWork(project)).next;
}

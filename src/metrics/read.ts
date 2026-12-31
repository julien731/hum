// Gathers what `hum metrics` reports: the trusted run records and reports of the control room, and
// what the code host says of each item's pull request. Reads only.

import type { PullRequest, Revert } from "../code-host/contract.js";
import { currentPullRequest, readItemPullRequests, readTrustedChangeRequests } from "../code-host/items.js";
import {
  type FeatureContent,
  type ItemContent,
  isDiscovered,
  isFeature,
  isItem,
  type RoomRecord,
  runsOf,
} from "../control-room/contract.js";
import type { Project } from "../project/project.js";
import { readTrusted, type TrustedState, trustPolicy } from "../trust/trust.js";
import { type GroupMetrics, groupByPairing } from "./groups.js";
import { type ItemFacts, type ItemMetrics, measureItem } from "./item.js";

export interface Metrics {
  /** The features measured, by name. */
  features: string[];
  /** Every item of those features, in the order the control room holds them. */
  items: ItemMetrics[];
  /** The items grouped by the tool and model that built them. */
  builders: GroupMetrics[];
  /** The items grouped by the tool and model that reviewed them. */
  reviewers: GroupMetrics[];
  /** How much was left out because it came from people the project doesn't trust. Counts only. */
  ignored: { records: number; labels: number; comments: number; pullRequests: number };
}

export type MetricsRead = { ok: true; metrics: Metrics } | { ok: false; message: string };

/** What the measurements are read from. */
export type MetricsSource = Pick<Project, "room" | "codeHost"> & { config: Pick<Project["config"], "trustedPeople"> };

/** The oldest record stands for a feature and for an item, as it does for sync. */
function oldest<R extends RoomRecord>(records: readonly R[], name: (record: R) => string): R[] {
  const seen = new Set<string>();
  return records.filter((record) => (seen.has(name(record)) ? false : Boolean(seen.add(name(record)))));
}

/** A person turns a report down by marking it dismissed, or by closing it as not planned. */
function defectsByItem(state: TrustedState): Map<string, number> {
  const defects = new Map<string, number>();
  for (const record of state.records.filter(isDiscovered)) {
    const { defectIn, status } = record.content.work;
    // Only a defect report names the item it is in.
    if (defectIn === undefined) continue;
    if (status === "dismissed" || record.closed === "not-planned") continue;
    defects.set(defectIn, (defects.get(defectIn) ?? 0) + 1);
  }
  return defects;
}

/** A revert names a commit in full or by its first characters. */
const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

function revertedBy(pull: PullRequest, reverts: readonly Revert[]): boolean {
  const merged = Date.parse(pull.mergedAt ?? "");
  const merge = pull.mergeCommit;
  return reverts.some(
    (revert) =>
      Date.parse(revert.at) >= merged &&
      (revert.pullRequests.includes(pull.number) ||
        (merge !== undefined && revert.commits.some((commit) => sameCommit(commit, merge)))),
  );
}

type Gathered = Omit<ItemFacts, "reverted" | "now">;

function itemsOf(state: TrustedState, feature: RoomRecord<FeatureContent>): RoomRecord<ItemContent>[] {
  return oldest(
    state.records.filter(isItem).filter((record) => record.content.feature === feature.content.feature),
    (record) => record.content.item,
  );
}

/** What the control room and the code host hold of each item of the features. */
async function gather(
  project: MetricsSource,
  state: TrustedState,
  features: ReadonlyArray<RoomRecord<FeatureContent>>,
): Promise<{ gathered: Gathered[]; ignoredPullRequests: number }> {
  const { room, codeHost, config } = project;
  const policy = trustPolicy(room, config.trustedPeople);
  const pulls = await readItemPullRequests(codeHost, policy);
  const defects = defectsByItem(state);
  const gathered: Gathered[] = [];
  for (const feature of features) {
    const runs = runsOf([feature]).filter((run) => run.plan === feature.content.feature);
    for (const record of itemsOf(state, feature)) {
      const { item, title } = record.content;
      const pull = currentPullRequest(pulls.byItem.get(item) ?? []);
      const handed = pull?.readyAt === undefined ? undefined : pull;
      gathered.push({
        feature: feature.content.feature,
        item,
        title,
        runs: runs.flatMap((run) =>
          run.items
            .filter((entry) => entry.item === item && entry.startedAt !== undefined)
            .map((entry) => ({ id: run.id, item: entry })),
        ),
        pullRequest: pull,
        commits: handed && (await codeHost.commits(handed.number)),
        changeRequests: handed && (await readTrustedChangeRequests(codeHost, policy, handed.number)),
        defects: defects.get(item) ?? 0,
      });
    }
  }
  return { gathered, ignoredPullRequests: pulls.ignored };
}

export async function readMetrics(
  project: MetricsSource,
  now: Date,
  wanted: readonly string[] = [],
): Promise<MetricsRead> {
  const state = await readTrusted(project.room, project.config.trustedPeople);
  const features = oldest(state.records.filter(isFeature), (record) => record.content.feature);
  const names = features.map((record) => record.content.feature);
  const unknown = wanted.filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    const known = names.length === 0 ? "It holds none yet." : `It holds: ${names.join(", ")}.`;
    return { ok: false, message: `The control room holds no feature named ${unknown.join(" or ")}. ${known}` };
  }
  const chosen = features.filter((record) => wanted.length === 0 || wanted.includes(record.content.feature));
  const { gathered, ignoredPullRequests } = await gather(project, state, chosen);

  // One read of the default branch answers for every item: its commits since the first merge.
  const merged = gathered.flatMap(({ pullRequest }) => (pullRequest?.mergedAt === undefined ? [] : [pullRequest]));
  const first = merged.map((pull) => pull.mergedAt ?? "").sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const reverts = first === undefined ? [] : await project.codeHost.reverts(first);

  const reverted = (pull: PullRequest | undefined) => pull?.mergedAt !== undefined && revertedBy(pull, reverts);
  const items = gathered.map((facts) => measureItem({ ...facts, reverted: reverted(facts.pullRequest), now }));
  return {
    ok: true,
    metrics: {
      features: chosen.map((record) => record.content.feature),
      items,
      builders: groupByPairing(items, (item) => item.builtBy),
      reviewers: groupByPairing(items, (item) => item.reviewedBy),
      ignored: { ...state.ignored, pullRequests: ignoredPullRequests },
    },
  };
}

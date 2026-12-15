// Anyone can open a pull request on a public repository and write an item's marker in it. So what
// the rest of Hum knows of pull requests comes through here, the way a control room's records come
// through src/trust/.

import { evidenceItem } from "../formats/evidence.js";
import type { TrustPolicy } from "../trust/trust.js";
import type { CodeHost, PullRequest } from "./contract.js";

export interface ItemPullRequests {
  /** Each item's pull requests, oldest first: opened by a trusted person, with the item's evidence marker. */
  byItem: Map<string, PullRequest[]>;
  /** How many pull requests carry an item's marker and were opened by someone untrusted. */
  ignored: number;
}

export async function readItemPullRequests(host: CodeHost, policy: TrustPolicy): Promise<ItemPullRequests> {
  const byItem = new Map<string, PullRequest[]>();
  let ignored = 0;
  for (const pull of await host.listPullRequests()) {
    const item = evidenceItem(pull.description);
    if (item === undefined) continue;
    if (!(await policy.isTrusted(pull.author))) {
      ignored++;
      continue;
    }
    byItem.set(item, [...(byItem.get(item) ?? []), pull]);
  }
  return { byItem, ignored };
}

/**
 * The pull request that says where an item stands: the merged one, else the open one opened last.
 * Undefined when every one was closed without being merged, which leaves the item as if it had none.
 */
export function currentPullRequest(pulls: readonly PullRequest[]): PullRequest | undefined {
  return (
    pulls.find((pull) => pull.state === "merged") ??
    pulls.findLast((pull) => pull.state === "draft" || pull.state === "ready")
  );
}

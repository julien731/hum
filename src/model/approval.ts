// When a spec or plan counts as approved (spec OQ-1, BR-6): merging is the approval.
//
// A document is approved once its `status: approved` reached the default branch through a pull
// request merged by a trusted person. The same pull request usually drafts and approves it. Every
// later change to the document is a new approval decision, made by whoever merges that change.

import type { DocumentStatus } from "./documents.js";

/** One change to a document on the default branch, oldest first. */
export interface DocumentChange {
  /** How the change reached the default branch. */
  via: "pull-request" | "direct-push";
  /** Who merged the pull request, or who pushed. */
  by: string;
  /** Whether `by` is trusted (see the trust rules). */
  trusted: boolean;
  /** The document's `status` after the change. */
  status: DocumentStatus | undefined;
}

export type Approval = { approved: true; approvedBy: string } | { approved: false; reason: string };

/**
 * Decides whether a document is approved from its history on the default branch. Changes on other
 * branches don't count, so a document that says `approved` only on a branch isn't approved.
 */
export function approvalOf(changesOnDefaultBranch: readonly DocumentChange[]): Approval {
  const last = changesOnDefaultBranch.at(-1);
  if (!last) return { approved: false, reason: "it isn't on the default branch yet" };
  if (last.status !== "approved") return { approved: false, reason: `its status is ${last.status ?? "missing"}` };
  if (last.via !== "pull-request") {
    return { approved: false, reason: `${last.by} changed it without a pull request` };
  }
  if (!last.trusted) return { approved: false, reason: `its last change was merged by ${last.by}, who isn't trusted` };
  return { approved: true, approvedBy: last.by };
}

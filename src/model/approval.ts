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

/** A document as the default branch holds it, with how its last change got there. */
export interface PublishedDocument {
  /** The default branch's name. */
  branch: string;
  text: string;
  /** Who made the last commit that changed the document. Empty when nobody is named. */
  author: string;
  /** Who merged the pull request that brought that commit to the branch. Undefined for a direct push. */
  mergedBy: string | undefined;
}

/** Whether two copies of a file are the same, whatever line endings git gave them on checkout. */
export const sameText = (a: string, b: string) => a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");

/**
 * Decides whether the copy of a document someone is about to act on is the approved one: it must
 * be, word for word, what the default branch holds, and that version must be approved. A copy
 * edited on a branch says `approved` too, and nobody has reviewed it.
 */
export async function approvalOfCopy(
  copy: { text: string; status: DocumentStatus | undefined },
  published: PublishedDocument | undefined,
  isTrusted: (person: string) => Promise<boolean>,
): Promise<Approval> {
  if (!published) return approvalOf([]);
  if (!sameText(copy.text, published.text)) {
    return { approved: false, reason: `it differs from the version on ${published.branch}` };
  }
  const by = published.mergedBy ?? published.author;
  return approvalOf([
    {
      via: published.mergedBy === undefined ? "direct-push" : "pull-request",
      by: by === "" ? "an account that no longer exists" : by,
      trusted: await isTrusted(by),
      status: copy.status,
    },
  ]);
}

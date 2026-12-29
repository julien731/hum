// The reviews of an item as its pull request holds them. Anyone can comment on a pull request and
// copy a review's marker, so only what trusted people wrote is read (M2/TD-12).

import { readTrustedComments } from "../code-host/items.js";
import type { Project } from "../project/project.js";
import { type PostedReview, readReviews } from "../review/comment.js";
import { trustPolicy } from "../trust/trust.js";

/** Oldest first. */
export async function postedReviews(project: Project, pullRequest: number, item: string): Promise<PostedReview[]> {
  const policy = trustPolicy(project.room, project.config.trustedPeople);
  const comments = await readTrustedComments(project.codeHost, policy, pullRequest);
  return readReviews(
    comments.map((comment) => comment.body),
    item,
  );
}

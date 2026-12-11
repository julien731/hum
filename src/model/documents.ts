// What Hum reads from a spec and a plan. The file formats themselves are in src/formats/.

export const DOCUMENT_STATUSES = ["draft", "approved"] as const;

/**
 * A feature's name is the name of its folder, `hum/specs/<feature>/`: lowercase words joined by
 * hyphens. The spec and the plan don't repeat it, so it can't disagree with the folder.
 */
export const FEATURE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** An entry with a stable ID: a business rule, an acceptance criterion, a technical decision. */
export interface Entry {
  id: string;
  /** The short title in bold after the ID, if any. */
  title: string;
  /** The rest of the entry's first line. */
  text: string;
  line: number;
}

export interface OpenQuestion extends Entry {
  /** A question is answered once its text starts with "Answered". Open questions can block items. */
  answered: boolean;
}

export interface Spec {
  file: string;
  /** The feature's name, from its folder. */
  id: string;
  /** Short uppercase prefix for the plan's item IDs, for example `M1` in `M1-2`. */
  key: string;
  title: string;
  status: DocumentStatus;
  rules: Entry[];
  criteria: Entry[];
  questions: OpenQuestion[];
}

export const ITEM_TYPES = ["build", "spike"] as const;
/**
 * - `build`: one capability a user would recognise, delivered as one pull request.
 * - `spike`: answers an open question with a throwaway prototype. Its output is a finding written
 *   into the plan or the spec, not code to merge.
 */
export type ItemType = (typeof ITEM_TYPES)[number];

export interface Dependency {
  item: string;
  reason: string;
  line: number;
}

export interface Footprint {
  /** Areas and modules the item is expected to touch. */
  areas: string[];
  /** Files and folders, when they are known. */
  paths: string[];
}

export interface WorkItem {
  id: string;
  title: string;
  type: ItemType;
  dependsOn: Dependency[];
  footprint: Footprint;
  criteria: Entry[];
  tests: string[];
  line: number;
}

export const SHARED_FILE_RULES = ["serial", "add-only"] as const;
/**
 * - `serial`: items that touch the file run one after another; the order of changes matters.
 * - `add-only`: items only add entries, so they can run together and conflicts are resolved by
 *   keeping both sides.
 */
export type SharedFileRuleKind = (typeof SHARED_FILE_RULES)[number];

export interface SharedFileRule {
  path: string;
  rule: SharedFileRuleKind;
  reason: string;
}

export interface Plan {
  file: string;
  /** The feature's name, from its folder. The plan belongs to the spec next to it. */
  spec: string;
  status: DocumentStatus;
  /** Line of `status` in the frontmatter. */
  statusLine: number;
  sharedFiles: SharedFileRule[];
  decisions: Entry[];
  items: WorkItem[];
}

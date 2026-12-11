// The lifecycle of a work item. Only two states are stored; the rest are worked out from facts
// that other systems already hold (PRINCIPLES.md, rule 4).

export const ITEM_STATES = ["draft", "approved", "ready", "running", "in-review", "blocked", "accepted"] as const;
export type ItemState = (typeof ITEM_STATES)[number];

/** Where each state comes from. */
export const STATE_SOURCES: Record<ItemState, { stored: boolean; source: string }> = {
  draft: { stored: false, source: "the plan's status in git is `draft`" },
  approved: { stored: true, source: "git: the plan was merged with `status: approved` (see approval.ts)" },
  ready: { stored: false, source: "every dependency is accepted and nothing blocks the item" },
  running: { stored: false, source: "a run record shows the item in progress" },
  "in-review": { stored: false, source: "the item's pull request is open" },
  blocked: { stored: true, source: "the control room: a blocked reason, set by Hum or a person" },
  accepted: { stored: false, source: "the item's pull request is merged" },
};

/** Every state change Hum allows. Anything not listed is refused. */
export const TRANSITIONS: Record<ItemState, readonly ItemState[]> = {
  draft: ["approved"],
  approved: ["ready", "draft"],
  ready: ["running", "blocked"],
  running: ["in-review", "blocked"],
  "in-review": ["accepted", "blocked"],
  blocked: ["ready", "running", "in-review"],
  accepted: [],
};

export function canTransition(from: ItemState, to: ItemState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** The facts an item's state is worked out from. */
export interface ItemFacts {
  /** The plan holding the item is approved. */
  planApproved: boolean;
  /** Every item it depends on is accepted. */
  dependenciesAccepted: boolean;
  /** Set when the control room records the item as blocked. */
  blockedReason?: string | undefined;
  /** A run is building the item now. */
  runActive: boolean;
  pullRequest?: "open" | "merged" | "closed" | undefined;
}

/**
 * Works out an item's state. A block only shows once the item has started to move (ready, running
 * or in review): an item still waiting on its dependencies isn't blocked, just not ready.
 */
export function deriveState(facts: ItemFacts): ItemState {
  if (facts.pullRequest === "merged") return "accepted";
  if (!facts.planApproved) return "draft";
  let state: ItemState;
  if (facts.pullRequest === "open") state = "in-review";
  else if (facts.runActive) state = "running";
  else if (facts.dependenciesAccepted) state = "ready";
  else return "approved";
  return facts.blockedReason ? "blocked" : state;
}

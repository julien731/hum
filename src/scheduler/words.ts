import type { ItemState } from "../model/lifecycle.js";
import type { BlockedReason } from "./schedule.js";

export function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** A question as one line: people write several, and the first says what is asked. */
export function oneLine(text: string): string {
  const [first = ""] = text.trim().split("\n");
  return first.length > 160 ? `${first.slice(0, 159)}…` : first;
}

/** The reason of a block, if it says anything: an issue edited by hand can hold an empty one. */
export function givenReason(reason: string | undefined): string | undefined {
  return reason?.trim() ? reason : undefined;
}

// A collision is only with work that has started. Ready or approved, its run stopped and can go on.
const STATE_WORDS: Partial<Record<ItemState, string>> = {
  "in-review": "in review",
  ready: "under way",
  approved: "under way",
};

/** Why an item can't start, as the end of a sentence about it. */
export function reasonText(reason: BlockedReason): string {
  switch (reason.kind) {
    case "dependency":
      return `waits on ${list(reason.items)}: ${reason.items.length === 1 ? "its pull request isn't" : "their pull requests aren't"} merged`;
    case "blocked": {
      const given = givenReason(reason.reason);
      return `blocked by ${reason.by}${given === undefined ? ", with no reason given" : `: ${oneLine(given)}`}`;
    }
    case "hold":
      return `held by ${reason.by}${reason.on === "feature" ? ", with its whole feature" : ""}`;
    case "collision": {
      const state = STATE_WORDS[reason.state] ?? reason.state;
      const areas = reason.on.every((overlap) => overlap.kind === "area");
      const what = `${areas ? (reason.on.length === 1 ? "the area " : "the areas ") : ""}${list(reason.on.map((overlap) => overlap.name))}`;
      return `collides with ${reason.with}, which is ${state}, on ${what}`;
    }
  }
}

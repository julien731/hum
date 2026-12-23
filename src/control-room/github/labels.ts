import { LABELS, type Label } from "../contract.js";
import type { LabelDefinition, LabelEvent } from "./client.js";

/** Hum creates the ones a repository doesn't have. */
export const LABEL_DEFINITIONS: readonly LabelDefinition[] = [
  { name: LABELS.inProgress, color: "1d76db", description: "Hum: a run is building this item" },
  { name: LABELS.inReview, color: "8250df", description: "Hum: this item's pull request is waiting for review" },
  { name: LABELS.blocked, color: "d1242f", description: "Hum: this item can't move on. The issue says why" },
  { name: LABELS.needsYou, color: "bf8700", description: "Hum: a question here is waiting for an answer" },
  {
    name: LABELS.discovered,
    color: "6e7781",
    description: "Hum: work an agent found outside its item. Not planned yet",
  },
  { name: LABELS.hold, color: "fbca04", description: "Hum: don't start this item, or any item of this feature" },
  { name: LABELS.problem, color: "e99695", description: "Hum: a problem with Hum itself, found during a run" },
  { name: LABELS.defect, color: "b60205", description: "Hum: a defect in an item that was already accepted" },
];

/** GitHub compares label names without regard to case. */
const key = (name: string) => name.toLowerCase();

/**
 * The labels on an issue with who applied each one, in the order they were applied. GitHub's list
 * of an issue's labels doesn't say who put them there; the issue's event history does. A label is
 * its last applier's: taking it off and putting it back changes whose it is.
 *
 * A label with no event to explain it gets an empty name, which the trust filter never trusts.
 */
export function labelsWithAuthors(names: readonly string[], events: readonly LabelEvent[]): Label[] {
  const applied = new Map<string, { by: string; at: number }>();
  for (const [at, event] of events.entries()) {
    if (event.added) applied.set(key(event.label), { by: event.actor, at });
    else applied.delete(key(event.label));
  }
  return names
    .map((name) => ({ name, by: applied.get(key(name))?.by ?? "", at: applied.get(key(name))?.at ?? events.length }))
    .sort((a, b) => a.at - b.at)
    .map(({ name, by }) => ({ name, by }));
}

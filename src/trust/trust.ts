// Who Hum listens to (spec BR-5). On a public repository anyone can open an issue or comment, and
// the control room is where Hum's work comes from. So everything read from a control room passes
// through this filter before the rest of Hum sees it: sync, state, and above all agents.
//
// This is the only place that decides trust. Adapters report who did what; they never filter.

import type { ControlRoom, ReadScope, RoomState } from "../control-room/contract.js";

declare const filtered: unique symbol;

/**
 * What a control room holds, with everything from untrusted people removed. Only `keepTrusted`
 * makes one, so code that asks for a `TrustedState` can't be handed unfiltered records by mistake.
 */
export type TrustedState = RoomState & {
  readonly [filtered]: true;
  /** How much was left out. Counts only: what untrusted people wrote goes no further. */
  readonly ignored: { records: number; labels: number; comments: number };
};

export interface TrustPolicy {
  isTrusted(person: string): Promise<boolean>;
}

/** Names compare whatever their case, with or without a leading `@` or spaces around them. */
function normalise(person: string): string {
  return person.trim().replace(/^@/, "").toLowerCase();
}

/**
 * The allow-list: the owner of the control room's project and the people who can write to it,
 * plus the people the project lists under `trust.allow` in hum/config.yaml.
 *
 * A policy asks the control room about each person once and remembers the answer, so make a new
 * one for each read. Someone who gains or loses access is seen on the next read.
 */
export function trustPolicy(room: Pick<ControlRoom, "canWrite">, allow: readonly string[] = []): TrustPolicy {
  const allowed = new Set(allow.map(normalise));
  const asked = new Map<string, Promise<boolean>>();
  return {
    isTrusted(person) {
      const name = normalise(person);
      // An adapter that can't tell who did something reports an empty name.
      if (name === "") return Promise.resolve(false);
      if (allowed.has(name)) return Promise.resolve(true);
      let answer = asked.get(name);
      if (!answer) {
        // Ask about the name the answer is kept under, so every spelling of it gets the same answer.
        answer = room.canWrite(name);
        asked.set(name, answer);
      }
      return answer;
    },
  };
}

/**
 * Drops everything that doesn't come from a trusted person:
 *
 * - a record created by someone untrusted, with all it holds, even if it claims to be one of Hum's;
 * - a label applied by someone untrusted;
 * - a comment written by someone untrusted.
 *
 * What a trusted person added to a trusted record stays, so an owner's answer is kept when an
 * outsider commented in the same thread.
 */
export async function keepTrusted(state: RoomState, policy: TrustPolicy): Promise<TrustedState> {
  const people = new Set<string>();
  for (const record of state.records) {
    people.add(record.createdBy);
    for (const label of record.labels) people.add(label.by);
    for (const comment of record.comments) people.add(comment.by);
  }
  const answers = new Map(
    await Promise.all([...people].map(async (person) => [person, await policy.isTrusted(person)] as const)),
  );
  const trusted = (person: string) => answers.get(person) === true;

  const ignored = { records: 0, labels: 0, comments: 0 };
  const records = [];
  for (const record of state.records) {
    if (!trusted(record.createdBy)) {
      ignored.records++;
      continue;
    }
    const labels = record.labels.filter((label) => trusted(label.by));
    const comments = record.comments.filter((comment) => trusted(comment.by));
    ignored.labels += record.labels.length - labels.length;
    ignored.comments += record.comments.length - comments.length;
    records.push({ ...record, labels, comments });
  }
  return { records, ignored } as unknown as TrustedState;
}

/**
 * Refuses to go on when the account Hum acts as isn't trusted. Its writes would be dropped by the
 * filter on the next read like any outsider's, so Hum wouldn't recognise its own records and would
 * create them again on every sync.
 */
export async function requireTrustedActor(
  room: Pick<ControlRoom, "canWrite" | "whoAmI">,
  allow: readonly string[] = [],
): Promise<void> {
  const actor = await room.whoAmI();
  if (await trustPolicy(room, allow).isTrusted(actor)) return;
  throw new Error(
    `Hum is acting as ${actor || "an unknown account"}, which this project doesn't trust, so it couldn't rely on its own records. ` +
      "Give that account write access, or list it under `trust.allow` in hum/config.yaml.",
  );
}

/**
 * Reads a control room through the trust filter. Everything in Hum reads a control room this way;
 * nothing but this function calls an adapter's `readState`.
 */
export async function readTrusted(
  room: ControlRoom,
  allow: readonly string[] = [],
  scope?: ReadScope,
): Promise<TrustedState> {
  return keepTrusted(await room.readState(scope), trustPolicy(room, allow));
}

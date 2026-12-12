import { describe, expect, it } from "vitest";
import {
  type Comment,
  escalationsOf,
  LABELS,
  type Label,
  ROOM_STATUSES,
  type RoomRecord,
  runsOf,
  STATUS_LABELS,
  statusOf,
} from "../../src/control-room/contract.js";
import { RunRecordSchema } from "../../src/model/records.js";

function record(labels: Label[] = [], comments: Comment[] = []): RoomRecord {
  return {
    ref: "1",
    createdBy: "olive",
    content: { kind: "feature", feature: "shopping-list", key: "SL", title: "A", synced: "s" },
    labels,
    comments,
  };
}

const run = (id: string, extra: object = {}) =>
  RunRecordSchema.parse({
    id,
    plan: "shopping-list",
    startedAt: "2026-12-01T09:00:00Z",
    items: [{ item: "SL-1" }],
    ...extra,
  });

describe("Hum's labels", () => {
  it("all start with hum:", () => {
    expect(Object.values(LABELS).every((name) => name.startsWith("hum:"))).toBe(true);
  });

  it("has one label for each status", () => {
    expect(Object.keys(STATUS_LABELS).sort()).toEqual([...ROOM_STATUSES].sort());
    expect(new Set(Object.values(STATUS_LABELS)).size).toBe(ROOM_STATUSES.length);
  });
});

describe("statusOf", () => {
  it("is undefined without a status label", () => {
    expect(
      statusOf(
        record([
          { name: "priority:high", by: "olive" },
          { name: LABELS.needsYou, by: "olive" },
        ]),
      ),
    ).toBeUndefined();
  });

  it("reads the status, who set it and the reason of a block", () => {
    expect(statusOf(record([{ name: LABELS.inReview, by: "olive" }]))).toEqual({ status: "in-review", by: "olive" });
    expect(statusOf(record([{ name: LABELS.blocked, by: "olive", note: "No design yet." }]))).toEqual({
      status: "blocked",
      by: "olive",
      reason: "No design yet.",
    });
  });

  it("shows a block a person applied by hand over the status Hum set", () => {
    const labels: Label[] = [
      { name: LABELS.inProgress, by: "olive" },
      { name: LABELS.blocked, by: "colin" },
    ];
    expect(statusOf(record(labels))).toEqual({ status: "blocked", by: "colin" });
    expect(
      statusOf(
        record([
          { name: LABELS.inProgress, by: "olive" },
          { name: LABELS.inReview, by: "olive" },
        ]),
      ),
    ).toEqual({
      status: "in-review",
      by: "olive",
    });
  });
});

describe("escalationsOf", () => {
  it("gives each reply to the latest question above it", () => {
    const comments: Comment[] = [
      { kind: "reply", by: "colin", body: "Nice work so far." },
      { kind: "escalation", by: "olive", id: "e1", body: "Which unit?" },
      { kind: "notice", by: "olive", body: "Hum put back the dependencies." },
      { kind: "reply", by: "colin", body: "Grams." },
      { kind: "reply", by: "olive", body: "And millilitres for liquids." },
      { kind: "escalation", by: "olive", id: "e2", body: "Round up or down?" },
      { kind: "run-report", by: "olive", run: run("r1") },
    ];

    expect(escalationsOf(record([], comments))).toEqual([
      {
        id: "e1",
        question: "Which unit?",
        by: "olive",
        answers: [
          { by: "colin", body: "Grams." },
          { by: "olive", body: "And millilitres for liquids." },
        ],
      },
      { id: "e2", question: "Round up or down?", by: "olive", answers: [] },
    ]);
  });

  it("is empty when nothing was asked", () => {
    expect(escalationsOf(record([], [{ kind: "reply", by: "colin", body: "Hello." }]))).toEqual([]);
  });
});

describe("runsOf", () => {
  it("takes the last report of each run, in the order the runs were first reported", () => {
    const first = record(
      [],
      [
        { kind: "run-report", by: "olive", run: run("r1") },
        { kind: "reply", by: "colin", body: "Go on." },
        { kind: "run-report", by: "olive", run: run("r2") },
      ],
    );
    const second = record(
      [],
      [{ kind: "run-report", by: "olive", run: run("r1", { endedAt: "2026-12-01T10:00:00Z" }) }],
    );

    expect(runsOf([first, second])).toEqual([run("r1", { endedAt: "2026-12-01T10:00:00Z" }), run("r2")]);
    expect(runsOf([record()])).toEqual([]);
  });
});

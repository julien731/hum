// Label mapping, and who applied a label (plan M1-4, AC-1 and AC-3).

import { describe, expect, it } from "vitest";
import { LABELS } from "../../../src/control-room/contract.js";
import type { LabelEvent } from "../../../src/control-room/github/client.js";
import { LABEL_DEFINITIONS, labelsWithAuthors } from "../../../src/control-room/github/labels.js";

const added = (label: string, actor: string): LabelEvent => ({ label, actor, added: true });
const removed = (label: string, actor: string): LabelEvent => ({ label, actor, added: false });

describe("Hum's labels in GitHub", () => {
  it("defines each of Hum's labels once, in a form GitHub accepts", () => {
    expect(LABEL_DEFINITIONS.map((label) => label.name).sort()).toEqual(Object.values(LABELS).sort());
    for (const label of LABEL_DEFINITIONS) {
      expect(label.color, label.name).toMatch(/^[0-9a-f]{6}$/);
      expect(label.description.length, label.name).toBeLessThanOrEqual(100);
      expect(label.description, label.name).toMatch(/^Hum: /);
    }
  });
});

describe("labelsWithAuthors", () => {
  it("names who applied each label, from the issue's events", () => {
    const events = [added("hum:in-progress", "olive"), added("priority:high", "colin")];
    expect(labelsWithAuthors(["hum:in-progress", "priority:high"], events)).toEqual([
      { name: "hum:in-progress", by: "olive" },
      { name: "priority:high", by: "colin" },
    ]);
  });

  it("gives a label to whoever applied it last", () => {
    const events = [
      added("hum:needs-you", "tess"),
      added("bug", "colin"),
      removed("hum:needs-you", "olive"),
      added("hum:needs-you", "olive"),
    ];
    // In the order they were applied, whatever order GitHub lists them in.
    expect(labelsWithAuthors(["hum:needs-you", "bug"], events)).toEqual([
      { name: "bug", by: "colin" },
      { name: "hum:needs-you", by: "olive" },
    ]);
  });

  it("matches label names whatever their case, as GitHub does", () => {
    expect(labelsWithAuthors(["Bug"], [added("bug", "colin")])).toEqual([{ name: "Bug", by: "colin" }]);
  });

  it("leaves out the labels that are no longer on the issue", () => {
    const events = [added("hum:blocked", "olive"), removed("hum:blocked", "olive"), added("bug", "colin")];
    expect(labelsWithAuthors(["bug"], events)).toEqual([{ name: "bug", by: "colin" }]);
  });

  it("names nobody for a label no event explains, or whose applier GitHub doesn't give", () => {
    expect(labelsWithAuthors(["bug", "hum:blocked"], [added("hum:blocked", "")])).toEqual([
      { name: "hum:blocked", by: "" },
      { name: "bug", by: "" },
    ]);
    // Put back by someone unknown after a known person took it off.
    const events = [added("bug", "colin"), removed("bug", "colin")];
    expect(labelsWithAuthors(["bug"], events)).toEqual([{ name: "bug", by: "" }]);
  });
});

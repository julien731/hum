import { describe, expect, it } from "vitest";
import { approvalOf, approvalOfCopy, type DocumentChange, type PublishedDocument } from "../../src/model/approval.js";

const merge = (by: string, status: DocumentChange["status"], trusted = true): DocumentChange => ({
  via: "pull-request",
  by,
  trusted,
  status,
});

describe("approvalOf", () => {
  it("approves a document drafted and approved in one merge", () => {
    expect(approvalOf([merge("owner", "approved")])).toEqual({ approved: true, approvedBy: "owner" });
  });

  it("doesn't count `approved` that is only on a branch", () => {
    expect(approvalOf([])).toEqual({ approved: false, reason: "it isn't on the default branch yet" });
    expect(approvalOf([merge("owner", "draft")])).toEqual({ approved: false, reason: "its status is draft" });
  });

  it("doesn't count a merge by an untrusted account", () => {
    expect(approvalOf([merge("stranger", "approved", false)])).toEqual({
      approved: false,
      reason: "its last change was merged by stranger, who isn't trusted",
    });
  });

  it("doesn't count a direct push", () => {
    expect(approvalOf([{ via: "direct-push", by: "owner", trusted: true, status: "approved" }])).toEqual({
      approved: false,
      reason: "owner changed it without a pull request",
    });
  });

  it("judges an approved plan by its latest merge", () => {
    const approved = merge("owner", "approved");
    expect(approvalOf([approved, merge("maintainer", "approved")])).toEqual({
      approved: true,
      approvedBy: "maintainer",
    });
    expect(approvalOf([approved, merge("stranger", "approved", false)]).approved).toBe(false);
    expect(approvalOf([approved, merge("owner", "draft")]).approved).toBe(false);
  });

  it("reports a missing status", () => {
    expect(approvalOf([merge("owner", undefined)])).toEqual({ approved: false, reason: "its status is missing" });
  });
});

describe("approvalOfCopy", () => {
  const text = "---\nstatus: approved\n---\n\n# Shopping list\n";
  const copy = { text, status: "approved" as const };
  const published = (extra: Partial<PublishedDocument> = {}): PublishedDocument => ({
    branch: "main",
    text,
    author: "colin",
    mergedBy: "olive",
    ...extra,
  });
  const trusting =
    (...people: string[]) =>
    async (person: string) =>
      people.includes(person);

  it("approves the copy that is what was merged by a trusted person", async () => {
    expect(await approvalOfCopy(copy, published(), trusting("olive"))).toEqual({ approved: true, approvedBy: "olive" });
  });

  it("goes by who merged, not who wrote", async () => {
    expect(await approvalOfCopy(copy, published(), trusting("colin"))).toEqual({
      approved: false,
      reason: "its last change was merged by olive, who isn't trusted",
    });
  });

  it("doesn't approve a copy that isn't on the default branch", async () => {
    expect(await approvalOfCopy(copy, undefined, trusting("olive"))).toEqual({
      approved: false,
      reason: "it isn't on the default branch yet",
    });
  });

  it("doesn't approve a copy that differs from the default branch's, by a word or by a space", async () => {
    for (const changed of [text.replace("Shopping", "Shipping"), `${text} `, text.replace("approved", "draft")]) {
      expect(
        await approvalOfCopy({ ...copy, text: changed }, published({ branch: "trunk" }), trusting("olive")),
      ).toEqual({ approved: false, reason: "it differs from the version on trunk" });
    }
  });

  it("takes Windows line endings for the same text", async () => {
    const windows = { ...copy, text: text.replace(/\n/g, "\r\n") };
    expect((await approvalOfCopy(windows, published(), trusting("olive"))).approved).toBe(true);
    expect((await approvalOfCopy(copy, published({ text: windows.text }), trusting("olive"))).approved).toBe(true);
  });

  it("doesn't approve what was pushed without a pull request", async () => {
    expect(await approvalOfCopy(copy, published({ mergedBy: undefined }), trusting("olive", "colin"))).toEqual({
      approved: false,
      reason: "colin changed it without a pull request",
    });
  });

  it("doesn't approve a draft, even merged", async () => {
    expect(await approvalOfCopy({ ...copy, status: "draft" }, published(), trusting("olive"))).toEqual({
      approved: false,
      reason: "its status is draft",
    });
  });

  it("doesn't trust a merger whose account is gone", async () => {
    const asked: string[] = [];
    const approval = await approvalOfCopy(copy, published({ mergedBy: "" }), async (person) => {
      asked.push(person);
      return person !== "";
    });
    expect(asked).toEqual([""]);
    expect(approval).toEqual({
      approved: false,
      reason: "its last change was merged by an account that no longer exists, who isn't trusted",
    });
  });
});

import { describe, expect, it } from "vitest";
import { approvalOf, type DocumentChange } from "../../src/model/approval.js";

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

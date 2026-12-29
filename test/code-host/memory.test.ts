import { MemoryCodeHost } from "../../src/code-host/memory.js";
import { codeHostContract } from "./suite.js";

codeHostContract("the in-memory code host", () => {
  const host = new MemoryCodeHost("olive");
  return {
    host,
    open: (opened) => host.open(opened),
    comment: (author, number, body) => host.commentAs(author, number, body),
    merge: (number, by) => host.merge(number, by),
    close: (number) => host.close(number),
    push: (branch, commit) => host.push(branch, commit),
    report: (commit, checks) => host.report(commit, checks),
  };
});

import { MemoryCodeHost } from "../../src/code-host/memory.js";
import { codeHostContract } from "./suite.js";

codeHostContract("the in-memory code host", () => {
  const host = new MemoryCodeHost();
  return {
    host,
    open: (opened) => host.open(opened),
    markReady: (number) => host.markReady(number),
    merge: (number, by) => host.merge(number, by),
    close: (number) => host.close(number),
    push: () => {},
    report: (commit, checks) => host.report(commit, checks),
  };
});

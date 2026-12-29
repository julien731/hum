export interface PlanningCase {
  skill: string;
  what: string;
  request: string;
  checkout(root: string, cwd: string): string;
  wrong(left: { cwd: string; script: string; before: { head: string; changed: string } }): string | undefined;
}
export const PLANNING_CASES: readonly PlanningCase[];

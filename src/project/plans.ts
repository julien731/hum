// Which of a project's plans count: the ones whose copy on disk, and whose spec's, are the approved
// ones. `hum sync` and `hum next` share the rule.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { parsePlan } from "../formats/plan.js";
import { validatePath } from "../formats/project.js";
import { parseSpec } from "../formats/spec.js";
import { approvalOfCopy } from "../model/approval.js";
import type { DocumentStatus, Plan, Spec } from "../model/documents.js";
import { trustPolicy } from "../trust/trust.js";
import type { Project } from "./project.js";

export interface ApprovedPlan {
  feature: string;
  spec: Spec;
  plan: Plan;
  /** The plan's text as it passed the check. The file itself changes when the checkout moves to another branch. */
  planText: string;
}

export interface LeftOutPlan {
  feature: string;
  reason: string;
}

/** Every plan.md under hum/specs/, by feature name. */
export function planFiles(root: string): string[] {
  const specs = join(root, "hum/specs");
  if (!existsSync(specs)) return [];
  return readdirSync(specs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(specs, entry.name, "plan.md"))
    .filter((file) => existsSync(file))
    .sort();
}

/** A plan as read from disk with its spec, approved or not. */
export interface PlanOnDisk {
  feature: string;
  /** The plan's file, from the project's root. */
  file: string;
  spec: Spec;
  plan: Plan;
  specText: string;
  planText: string;
}

/** Reads a plan that passed validation, with its spec. */
export function readPlan(root: string, path: string): PlanOnDisk {
  const folder = dirname(path);
  const feature = basename(folder);
  const file = relative(root, path);
  const specText = readFileSync(join(folder, "spec.md"), "utf8");
  const planText = readFileSync(path, "utf8");
  const spec = parseSpec(specText, join(dirname(file), "spec.md"), feature).value;
  const plan = parsePlan(planText, file, feature).value;
  if (!spec || !plan) throw new Error(`${file} passed validation but couldn't be read.`);
  return { feature, file, spec, plan, specText, planText };
}

/**
 * Tells why a plan on disk doesn't count, or resolves to undefined when its spec and itself are the
 * approved ones. The plan isn't looked up when its spec is refused.
 */
export function approvalCheck(project: Project) {
  const { isTrusted } = trustPolicy(project.room, project.config.trustedPeople);
  const refusal = async (file: string, copy: { text: string; status: DocumentStatus | undefined }) => {
    const approval = await approvalOfCopy(copy, await project.published(file), isTrusted);
    return approval.approved ? undefined : `${file} isn't approved: ${approval.reason}`;
  };
  return async ({ file, spec, plan, specText, planText }: PlanOnDisk) =>
    (await refusal(join(dirname(file), "spec.md"), { text: specText, status: spec.status })) ??
    (await refusal(file, { text: planText, status: plan.status }));
}

export async function readApprovedPlans(
  project: Project,
): Promise<{ approved: ApprovedPlan[]; leftOut: LeftOutPlan[] }> {
  const { root } = project;
  const refusal = approvalCheck(project);
  const approved: ApprovedPlan[] = [];
  const leftOut: LeftOutPlan[] = [];
  for (const path of planFiles(root)) {
    if (validatePath(relative(root, path), root).diagnostics.length > 0) {
      leftOut.push({ feature: basename(dirname(path)), reason: "it has errors: run `hum validate`" });
      continue;
    }
    const read = readPlan(root, path);
    const { feature, spec, plan, planText } = read;
    const refused = plan.status === "approved" ? await refusal(read) : "the plan is a draft";
    if (refused !== undefined) leftOut.push({ feature, reason: refused });
    else approved.push({ feature, spec, plan, planText });
  }
  return { approved, leftOut };
}

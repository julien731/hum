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

/** Tells why a document on disk isn't the approved one, or resolves to undefined when it is. */
export function approvalCheck(project: Project) {
  const { isTrusted } = trustPolicy(project.room, project.config.trustedPeople);
  return async (document: { file: string; text: string; status: DocumentStatus | undefined }) => {
    const file = relative(project.root, document.file);
    const approval = await approvalOfCopy(document, await project.published(file), isTrusted);
    return approval.approved ? undefined : `${file} isn't approved: ${approval.reason}`;
  };
}

export async function readApprovedPlans(
  project: Project,
): Promise<{ approved: ApprovedPlan[]; leftOut: LeftOutPlan[] }> {
  const { root } = project;
  const refusal = approvalCheck(project);
  const approved: ApprovedPlan[] = [];
  const leftOut: LeftOutPlan[] = [];
  for (const file of planFiles(root)) {
    const folder = dirname(file);
    const feature = basename(folder);
    const specFile = join(folder, "spec.md");
    if (validatePath(relative(root, file), root).diagnostics.length > 0) {
      leftOut.push({ feature, reason: "it has errors: run `hum validate`" });
      continue;
    }
    const specText = readFileSync(specFile, "utf8");
    const planText = readFileSync(file, "utf8");
    const spec = parseSpec(specText, relative(root, specFile), feature).value;
    const plan = parsePlan(planText, relative(root, file), feature).value;
    if (!spec || !plan) throw new Error(`${relative(root, file)} passed validation but couldn't be read.`);
    if (plan.status !== "approved") {
      leftOut.push({ feature, reason: "the plan is a draft" });
      continue;
    }
    const refused =
      (await refusal({ file: specFile, text: specText, status: spec.status })) ??
      (await refusal({ file, text: planText, status: plan.status }));
    if (refused !== undefined) leftOut.push({ feature, reason: refused });
    else approved.push({ feature, spec, plan, planText });
  }
  return { approved, leftOut };
}

// Validates Hum's files: one file, a feature folder, or a whole hum/ folder.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { FEATURE_NAME, type Plan, type Spec } from "../model/documents.js";
import { parseConfig } from "./config.js";
import { type Diagnostic, sortDiagnostics } from "./diagnostics.js";
import { parsePlan } from "./plan.js";
import { parseSpec } from "./spec.js";

export const KNOWN_FILES = ["spec.md", "plan.md", "config.yaml"] as const;

export interface ValidationResult {
  /** Files checked, relative to the working directory. */
  files: string[];
  diagnostics: Diagnostic[];
}

/** Every spec.md, plan.md and config.yaml under a folder, skipping hidden folders and node_modules. */
function collect(folder: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...collect(path));
    else if ((KNOWN_FILES as readonly string[]).includes(entry.name)) found.push(path);
  }
  return found.sort();
}

export function validatePath(target: string, cwd: string): ValidationResult {
  const absolute = resolve(cwd, target);
  const isFolder = statSync(absolute).isDirectory();
  if (!isFolder && !(KNOWN_FILES as readonly string[]).includes(basename(absolute))) {
    const file = relative(cwd, absolute);
    return {
      files: [file],
      diagnostics: [{ file, line: 1, message: `Hum doesn't know this file: it validates ${KNOWN_FILES.join(", ")}` }],
    };
  }
  const files = isFolder ? collect(absolute) : [absolute];
  const diagnostics: Diagnostic[] = [];
  const specs = new Map<string, Spec>();
  const plans: Plan[] = [];

  const load = (path: string) => {
    const file = relative(cwd, path);
    const text = readFileSync(path, "utf8");
    const name = basename(path);
    if (name === "config.yaml") {
      diagnostics.push(...parseConfig(text, file).diagnostics);
    } else if (name === "spec.md") {
      const { value, diagnostics: found } = parseSpec(text, file, basename(dirname(path)));
      diagnostics.push(...found);
      if (value) specs.set(dirname(path), value);
    } else {
      const { value, diagnostics: found } = parsePlan(text, file, basename(dirname(path)));
      diagnostics.push(...found);
      if (value) plans.push({ ...value, file: path });
    }
  };
  for (const path of files) load(path);

  // A plan is checked against the spec next to it, even when only the plan was named. That spec is
  // then checked too: if it's broken, the plan can't be checked against it, and saying nothing
  // would let the plan pass.
  for (const plan of plans) {
    const folder = dirname(plan.file);
    const specPath = join(folder, "spec.md");
    if (!files.includes(specPath) && existsSync(specPath)) {
      files.push(specPath);
      const { value, diagnostics: found } = parseSpec(
        readFileSync(specPath, "utf8"),
        relative(cwd, specPath),
        basename(folder),
      );
      diagnostics.push(...found);
      if (value) specs.set(folder, value);
    }
    diagnostics.push(
      ...checkPlanAgainstSpec({ ...plan, file: relative(cwd, plan.file) }, specs.get(folder), existsSync(specPath)),
    );
  }
  for (const [folder, spec] of specs) {
    if (!FEATURE_NAME.test(spec.id) && files.includes(join(folder, "spec.md"))) {
      diagnostics.push({
        file: spec.file,
        line: 1,
        message: `The feature folder "${spec.id}" should be named in lowercase words joined by hyphens`,
      });
    }
  }

  return { files: files.map((path) => relative(cwd, path)), diagnostics: sortDiagnostics(diagnostics) };
}

function checkPlanAgainstSpec(plan: Plan, spec: Spec | undefined, specExists: boolean): Diagnostic[] {
  const at = (line: number, message: string) => ({ file: plan.file, line, message });
  if (!specExists) return [at(1, "A plan needs its spec: there is no spec.md next to it")];
  if (!spec) return []; // The spec has its own errors.
  const diagnostics: Diagnostic[] = [];
  if (plan.status === "approved" && spec.status !== "approved") {
    diagnostics.push(at(plan.statusLine, "The plan is approved but its spec is still a draft"));
  }
  for (const item of plan.items) {
    if (!item.id.startsWith(`${spec.key}-`)) {
      diagnostics.push(
        at(item.line, `${item.id} should start with the spec's key, ${spec.key}- (for example ${spec.key}-1)`),
      );
    }
  }
  return diagnostics;
}

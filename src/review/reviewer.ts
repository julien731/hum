// Which agent tool and model review an item, and which run its QA pass (M2/TD-11). A review is
// independent when another family of models than the builder's does it; when none can, it still
// runs, in a fresh context, and says what it is (M2/BR-5).

import { AGENT_TOOLS, type AgentTool, type Role, type RoleMap } from "../model/roles.js";

export interface Agent {
  tool: AgentTool;
  model: string;
  role: Role;
}

export interface Reviewer extends Agent {
  independent: boolean;
  /** Why the review isn't independent, for the person who reads its result. */
  because?: string;
}

export type Chosen<T> = ({ ok: true } & T) | { ok: false; message: string };

export interface Choice {
  /** The tool that built the item. Undefined when no session reported one. */
  builder: AgentTool | undefined;
  roles: RoleMap;
  /** Whether a tool's command is on this machine. */
  installed(tool: AgentTool): boolean;
}

/** Claude Code and Codex CLI run their vendor's models only, so the same tool is the same family. */
const SEVERAL_FAMILIES: readonly AgentTool[] = ["opencode"];

const NAMES: Record<AgentTool, string> = { "claude-code": "Claude Code", codex: "Codex CLI", opencode: "OpenCode" };

export const toolName = (tool: AgentTool) => NAMES[tool];

function strongHere(choice: Choice, first: AgentTool | undefined): Agent | undefined {
  const order = first === undefined ? AGENT_TOOLS : [first, ...AGENT_TOOLS.filter((tool) => tool !== first)];
  for (const tool of order) {
    const model = choice.roles["strong-reasoning"]?.[tool];
    if (model !== undefined && choice.installed(tool)) return { tool, model, role: "strong-reasoning" };
  }
  return undefined;
}

const nothing = (step: string) =>
  `No agent tool on this machine can run ${step}: it takes one that is installed and has a model for the \`strong-reasoning\` role, under \`roles\` in hum/config.yaml.`;

/** Why the tool the project names can't give an independent review, or undefined when it can. */
function unfit(choice: Choice, builder: AgentTool, wanted: AgentTool): string | undefined {
  if (wanted === builder && !SEVERAL_FAMILIES.includes(wanted)) {
    return `\`review.reviewer\` names ${NAMES[wanted]} for what ${NAMES[wanted]} built, and it runs one family of models`;
  }
  if (!choice.installed(wanted)) return `${NAMES[wanted]} isn't installed on this machine`;
  if (choice.roles["different-family"]?.[wanted] === undefined) {
    return `hum/config.yaml has no model for the \`different-family\` role in ${NAMES[wanted]} (\`roles.different-family.${wanted}\`)`;
  }
  return undefined;
}

/** `reviewers` says, by the tool that built an item, which tool reviews it. */
export function chooseReviewer(choice: Choice, reviewers: Record<AgentTool, AgentTool>): Chosen<Reviewer> {
  const { builder } = choice;
  const wanted = builder === undefined ? undefined : reviewers[builder];
  const because =
    builder === undefined || wanted === undefined
      ? "no session reported which agent tool built the item"
      : unfit(choice, builder, wanted);
  if (wanted !== undefined && because === undefined) {
    const model = choice.roles["different-family"]?.[wanted] as string;
    return { ok: true, tool: wanted, model, role: "different-family", independent: true };
  }
  const fallback = strongHere(choice, builder);
  if (fallback === undefined) return { ok: false, message: nothing("the review") };
  return { ok: true, ...fallback, independent: false, ...(because === undefined ? {} : { because }) };
}

/** The QA pass runs in the builder's tool, or in whichever one this machine has. */
export function chooseChecker(choice: Choice): Chosen<Agent> {
  const found = strongHere(choice, choice.builder);
  return found === undefined ? { ok: false, message: nothing("the QA pass") } : { ok: true, ...found };
}

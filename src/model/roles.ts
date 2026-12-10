// Steps name the kind of model they need, never a model (PRINCIPLES.md, rule 6). Each project maps
// roles to models per agent tool in hum/config.yaml.

export const ROLES = ["strong-reasoning", "fast-cheap", "different-family"] as const;
export type Role = (typeof ROLES)[number];

export const AGENT_TOOLS = ["claude-code", "codex", "opencode"] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];

/** role → tool → model name, as written in hum/config.yaml. */
export type RoleMap = Partial<Record<Role, Partial<Record<AgentTool, string>>>>;

export type RoleResolution = { ok: true; model: string } | { ok: false; error: string };

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function resolveRole(roles: RoleMap, role: string, tool: string): RoleResolution {
  if (!isRole(role)) return { ok: false, error: `Unknown role "${role}". Roles: ${ROLES.join(", ")}.` };
  if (!(AGENT_TOOLS as readonly string[]).includes(tool)) {
    return { ok: false, error: `Unknown agent tool "${tool}". Tools: ${AGENT_TOOLS.join(", ")}.` };
  }
  const model = roles[role]?.[tool as AgentTool];
  if (!model) {
    return {
      ok: false,
      error: `No model for role "${role}" in ${tool}. Add \`roles.${role}.${tool}\` to hum/config.yaml.`,
    };
  }
  return { ok: true, model };
}

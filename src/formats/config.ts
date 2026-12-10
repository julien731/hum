import { z } from "zod";
import { AGENT_TOOLS, ROLES, type RoleMap } from "../model/roles.js";
import type { Parsed } from "./spec.js";
import { checkSchema, parseLocatedYaml } from "./yaml.js";

const toolModels = z.partialRecord(
  z.enum(AGENT_TOOLS, { error: `expected one of ${AGENT_TOOLS.join(", ")}` }),
  z.string().min(1),
);

/** hum/config.yaml: the project's settings. Every section is optional. */
export const ConfigSchema = z.strictObject({
  control_room: z
    .strictObject({
      adapter: z.enum(["github"]),
      repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/, { error: "expected owner/name" }),
    })
    .optional(),
  trust: z
    .strictObject({
      /** People trusted on top of the repository owner and its collaborators with write access. */
      allow: z.array(z.string().min(1)).default([]),
    })
    .optional(),
  roles: z.partialRecord(z.enum(ROLES, { error: `expected one of ${ROLES.join(", ")}` }), toolModels).optional(),
});

export interface Config {
  file: string;
  controlRoom: { adapter: "github"; repository: string } | undefined;
  trustedPeople: string[];
  roles: RoleMap;
}

export function parseConfig(text: string, file: string): Parsed<Config> {
  const located = parseLocatedYaml(text, file, 1);
  const { value, diagnostics } = checkSchema(located, ConfigSchema, file, "Config");
  if (!value) return { value: undefined, diagnostics };
  return {
    value: {
      file,
      controlRoom: value.control_room,
      trustedPeople: value.trust?.allow ?? [],
      roles: (value.roles ?? {}) as RoleMap,
    },
    diagnostics,
  };
}

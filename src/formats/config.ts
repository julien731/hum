import { z } from "zod";
import { AGENT_TOOLS, ROLES, type RoleMap } from "../model/roles.js";
import type { Parsed } from "./spec.js";
import { checkSchema, parseLocatedYaml } from "./yaml.js";

const toolModels = z.partialRecord(
  z.enum(AGENT_TOOLS, { error: `expected one of ${AGENT_TOOLS.join(", ")}` }),
  z.string().min(1),
);

/**
 * Where Hum keeps its records. `adapter` picks the control room, and the other fields are that
 * adapter's own settings: a GitHub repository here, a team or a project for other adapters.
 */
const ControlRoomSchema = z.discriminatedUnion(
  "adapter",
  [
    z.strictObject({
      adapter: z.literal("github"),
      repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/, { error: "expected owner/name" }),
    }),
  ],
  { error: "expected adapter: github" },
);
export type ControlRoomConfig = z.infer<typeof ControlRoomSchema>;

/** hum/config.yaml: the project's settings. Every section is optional. */
export const ConfigSchema = z.strictObject({
  control_room: ControlRoomSchema.optional(),
  trust: z
    .strictObject({
      /** People trusted on top of the repository owner and its collaborators with write access. */
      allow: z.array(z.string().min(1)).default([]),
    })
    .optional(),
  roles: z.partialRecord(z.enum(ROLES, { error: `expected one of ${ROLES.join(", ")}` }), toolModels).optional(),
  evidence: z
    .strictObject({
      /** Whether pull requests say which agents and models wrote and reviewed them. */
      ai_disclosure: z.boolean().default(true),
    })
    .optional(),
});

export interface Config {
  file: string;
  controlRoom: ControlRoomConfig | undefined;
  trustedPeople: string[];
  roles: RoleMap;
  /** Pull requests include the AI disclosure section. Run records name the models either way. */
  aiDisclosure: boolean;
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
      aiDisclosure: value.evidence?.ai_disclosure ?? true,
    },
    diagnostics,
  };
}

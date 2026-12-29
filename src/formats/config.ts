import { z } from "zod";
import { AGENT_TOOLS, type AgentTool, ROLES, type Role, type RoleMap } from "../model/roles.js";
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

/** What an item's run may use before Hum stops it and asks a person. */
export interface Limits {
  localFixRounds: number;
  ciFixRounds: number;
  reviewCycles: number;
  /** Run time, not counting the time the item spent blocked. */
  hours: number;
  /** What the agent tools report having spent. Undefined: no limit. */
  spendUsd: number | undefined;
}

/** Generous on purpose: an agent given too little stops early (M2/BR-8). */
export const DEFAULT_LIMITS: Limits = {
  localFixRounds: 2,
  ciFixRounds: 2,
  reviewCycles: 3,
  hours: 6,
  spendUsd: undefined,
};

/** One of the project's own checks, such as its linter or its tests. */
export interface CheckCommand {
  name: string;
  /** A shell command, run from the project's root. It passes when it exits with code 0. */
  run: string;
}

export interface Checks {
  commands: CheckCommand[];
  /** Which files are tests, as patterns from the project's root. */
  tests: string[];
  /** Whether the comments an item adds are checked for what they cite (M2/TD-18). */
  comments: boolean;
}

/** Layouts most projects use. A project with another one lists its own under `checks.tests`. */
export const DEFAULT_TEST_FILES = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/*_test.*",
  "**/*_spec.*",
  "**/test_*.*",
  "**/*Test.*",
  "**/*Tests.*",
  "**/__tests__/**",
  "**/src/test/**",
  "test/**",
  "tests/**",
  "spec/**",
];

/** Authentication, payments, migrations and secrets (M2/TD-12). */
export const DEFAULT_SENSITIVE_PATHS = [
  "**/auth/**",
  "**/*auth.*",
  "**/*authentication*",
  "**/*login*",
  "**/*password*",
  "**/*session*",
  "**/payment*/**",
  "**/*payment*",
  "**/billing/**",
  "**/*billing*",
  "**/*checkout*",
  "**/migrations/**",
  "**/migrate/**",
  "**/*secret*",
  "**/*credential*",
  "**/.env*",
  "**/*.pem",
  "**/*.key",
];

/** Which tool reviews what each tool built (M2/TD-11). OpenCode reviews itself, on another provider's model. */
export const DEFAULT_REVIEWERS: Record<AgentTool, AgentTool> = {
  "claude-code": "codex",
  codex: "claude-code",
  opencode: "opencode",
};

export interface ReviewSettings {
  /** By the tool that built the item: the tool that reviews it. */
  reviewer: Record<AgentTool, AgentTool>;
  /** Paths the reviewer isn't handed, on top of the ones Hum always leaves out. */
  ignore: string[];
  /** A change of more lines than this, after the filter, gets a full review. */
  fullAbove: number;
  /** How long one review may take before Hum stops it. */
  minutes: number;
}

export const DEFAULT_REVIEW: ReviewSettings = {
  reviewer: DEFAULT_REVIEWERS,
  ignore: [],
  fullAbove: 400,
  minutes: 20,
};

export interface QaSettings {
  enabled: boolean;
  /** How long one QA pass may take before Hum stops it. */
  minutes: number;
}

export const DEFAULT_QA: QaSettings = { enabled: true, minutes: 30 };

/** The files of extra structure a skill keeps under `references/`, by name. */
export const STRUCTURE_FILES = ["plan-template", "step-list", "reasoning"] as const;
export type StructureFile = (typeof STRUCTURE_FILES)[number];

/** Gives one pairing of role, tool and model extra structure. Without `model`, every model of the tool. */
export interface StructureRule {
  role: Role;
  tool: AgentTool;
  model: string | undefined;
  files: StructureFile[];
}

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
  limits: z
    .strictObject({
      local_fix_rounds: z.int().nonnegative().default(DEFAULT_LIMITS.localFixRounds),
      ci_fix_rounds: z.int().nonnegative().default(DEFAULT_LIMITS.ciFixRounds),
      review_cycles: z.int().positive().default(DEFAULT_LIMITS.reviewCycles),
      hours: z.number().positive().default(DEFAULT_LIMITS.hours),
      spend_usd: z.number().positive().optional(),
    })
    .optional(),
  checks: z
    .strictObject({
      commands: z
        .array(z.strictObject({ name: z.string().min(1), run: z.string().min(1) }))
        .default([])
        .refine((commands) => new Set(commands.map((command) => command.name)).size === commands.length, {
          error: "two checks have the same name",
        }),
      tests: z.array(z.string().min(1)).optional(),
      comments: z.boolean().default(true),
    })
    .optional(),
  structure: z
    .array(
      z.strictObject({
        role: z.enum(ROLES, { error: `expected one of ${ROLES.join(", ")}` }),
        tool: z.enum(AGENT_TOOLS, { error: `expected one of ${AGENT_TOOLS.join(", ")}` }),
        model: z.string().min(1).optional(),
        files: z
          .array(z.enum(STRUCTURE_FILES, { error: `expected one of ${STRUCTURE_FILES.join(", ")}` }))
          .min(1, { error: "expected at least one file" }),
      }),
    )
    .optional(),
  review: z
    .strictObject({
      sensitive_paths: z.array(z.string().min(1)).optional(),
      reviewer: z
        .partialRecord(
          z.enum(AGENT_TOOLS, { error: `expected one of ${AGENT_TOOLS.join(", ")}` }),
          z.enum(AGENT_TOOLS, { error: `expected one of ${AGENT_TOOLS.join(", ")}` }),
        )
        .optional(),
      ignore: z.array(z.string().min(1)).optional(),
      full_above: z.int().nonnegative().optional(),
      timeout_minutes: z.number().positive().optional(),
    })
    .optional(),
  qa: z
    .strictObject({
      enabled: z.boolean().default(true),
      timeout_minutes: z.number().positive().optional(),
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
  limits: Limits;
  checks: Checks;
  structure: StructureRule[];
  /** Paths whose changes are always shown to a person (M2/BR-15), and that call for a full review. */
  sensitivePaths: string[];
  review: ReviewSettings;
  qa: QaSettings;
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
      limits: value.limits
        ? {
            localFixRounds: value.limits.local_fix_rounds,
            ciFixRounds: value.limits.ci_fix_rounds,
            reviewCycles: value.limits.review_cycles,
            hours: value.limits.hours,
            spendUsd: value.limits.spend_usd,
          }
        : DEFAULT_LIMITS,
      checks: {
        commands: value.checks?.commands ?? [],
        tests: value.checks?.tests ?? DEFAULT_TEST_FILES,
        comments: value.checks?.comments ?? true,
      },
      structure: (value.structure ?? []).map(({ role, tool, model, files }) => ({ role, tool, model, files })),
      sensitivePaths: value.review?.sensitive_paths ?? DEFAULT_SENSITIVE_PATHS,
      review: {
        reviewer: { ...DEFAULT_REVIEWERS, ...value.review?.reviewer },
        ignore: value.review?.ignore ?? DEFAULT_REVIEW.ignore,
        fullAbove: value.review?.full_above ?? DEFAULT_REVIEW.fullAbove,
        minutes: value.review?.timeout_minutes ?? DEFAULT_REVIEW.minutes,
      },
      qa: {
        enabled: value.qa?.enabled ?? DEFAULT_QA.enabled,
        minutes: value.qa?.timeout_minutes ?? DEFAULT_QA.minutes,
      },
    },
    diagnostics,
  };
}

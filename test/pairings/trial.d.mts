import type { Sandbox, Tool, Trial } from "../tools/trial.mjs";

export interface Pairing {
  tool: Tool;
  model: string;
}

export interface PairingTrial extends Trial, Pairing {
  structured: boolean;
}

export interface Machine {
  /** The agent tools installed, by their command. */
  tools: string[];
  installed(command: string): boolean;
  /** The models a tool offers on this machine. Undefined for a tool that can't say. */
  models(tool: Tool): string[] | undefined;
}

export interface Build {
  trial: PairingTrial;
  wrong: string | undefined;
  costUsd: number | undefined;
}

export const DEFAULT_PAIRINGS: string;
export const PAIRINGS_VARIABLE: string;
export function pairingName(pairing: Pairing): string;
export function parsePairings(list: string): Pairing[];
export function readPairings(root: string): Pairing[];
export function notSetUp(pairing: Pairing, machine: Pick<Machine, "installed" | "models">): string | undefined;
export function structureSettings(tool: Tool): string;
export function planPairings(pairings: readonly Pairing[], onMachine: readonly string[]): { run: string; trials: PairingTrial[] };
export function sideBySide(
  builds: readonly Build[],
  measured: ReadonlyArray<{ item: string; reviewResults: readonly string[] }>,
): string;
export function runTrial(options: {
  pairings: readonly Pairing[];
  machine: Machine;
  sandbox: { repository: string; token: string } | undefined;
  open(run: string): Pick<Sandbox, "publish" | "wrongWith" | "cleanup" | "scrub">;
  build(
    box: Pick<Sandbox, "publish" | "wrongWith" | "cleanup" | "scrub">,
    trial: PairingTrial,
  ): Promise<{ code: number | null; output: string; costUsd?: number | undefined }>;
  measure(
    box: Pick<Sandbox, "publish" | "wrongWith" | "cleanup" | "scrub">,
    trials: readonly PairingTrial[],
  ): Promise<{ text: string; items: ReadonlyArray<{ item: string; reviewResults: readonly string[] }> }>;
  print(line: string): void;
  keep?: boolean;
}): Promise<number>;

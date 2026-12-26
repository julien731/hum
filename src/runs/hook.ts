// What a hook answers in an agent session (M2/TD-10). It works from the copy under `.git/hum/` and the
// clock alone, so it costs a session nothing it can notice. The limits don't rest on it: the `hum item`
// commands refuse at a limit whether a hook ran or not.

import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import type { LimitKind } from "../model/records.js";
import { allowanceOf, budgetLine, exhausted, limitWords, usageOf } from "./budget.js";
import type { CachedItem } from "./cache.js";
import { openBlock } from "./record.js";

const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse"] as const;

/**
 * The fields Hum reads of what Claude Code and Codex CLI send a hook on standard input. OpenCode's
 * entry file sends the same shape.
 */
const HookEventSchema = z.object({
  hook_event_name: z.enum(EVENTS),
  session_id: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  tool_name: z.string().optional(),
  tool_input: z.object({ command: z.string().optional() }).optional(),
});

export type HookEvent = z.infer<typeof HookEventSchema>;

/** Undefined for anything that isn't an event Hum answers. */
export function readHookEvent(text: string): HookEvent | undefined {
  try {
    const parsed = HookEventSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** A part of a shell command: what it adds to the word it is in, and where the next one starts. */
interface Part {
  text: string;
  next: number;
}

/** One character, or the one a backslash escapes. Undefined where the shell would run another command. */
function readCharacter(command: string, at: number): Part | undefined {
  if (command.startsWith("`", at) || command.startsWith("$(", at)) return undefined;
  const escapes = command.startsWith("\\", at) && at + 1 < command.length;
  const from = escapes ? at + 1 : at;
  return { text: command.charAt(from), next: from + 1 };
}

/** Undefined when the quote is never closed. */
function readSingleQuoted(command: string, at: number): Part | undefined {
  const end = command.indexOf("'", at + 1);
  return end === -1 ? undefined : { text: command.slice(at + 1, end), next: end + 1 };
}

/** Undefined when the quote is never closed, or when it runs another command, which double quotes allow. */
function readDoubleQuoted(command: string, at: number): Part | undefined {
  let text = "";
  let next = at + 1;
  while (next < command.length && command[next] !== '"') {
    const read = readCharacter(command, next);
    if (!read) return undefined;
    text += read.text;
    next = read.next;
  }
  return next < command.length ? { text, next: next + 1 } : undefined;
}

function readPart(command: string, at: number): Part | undefined {
  const char = command.charAt(at);
  if (char === "'") return readSingleQuoted(command, at);
  if (char === '"') return readDoubleQuoted(command, at);
  if (/[;&|<>()\n\r]/.test(char)) return undefined;
  return readCharacter(command, at);
}

/** The words of a shell command, or undefined when it does more than run one program. */
function singleCommand(command: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let at = 0;
  while (at < command.length) {
    if (/[^\S\n\r]/.test(command.charAt(at))) {
      if (word !== undefined) words.push(word);
      word = undefined;
      at++;
      continue;
    }
    const part = readPart(command, at);
    if (!part) return undefined;
    word = (word ?? "") + part.text;
    at = part.next;
  }
  if (word !== undefined) words.push(word);
  return words;
}

/**
 * Whether a shell command runs Hum's CLI and nothing else: `hum …`, or `node` on the very script
 * that is answering. A command that goes on to anything else doesn't count, even after a `hum` call.
 */
export function onlyCallsHum(command: string, script: string, cwd: string): boolean {
  const words = singleCommand(command);
  if (!words) return false;
  const [program, first] = words;
  if (program === "hum") return true;
  if (program !== "node" || first === undefined) return false;
  return (isAbsolute(first) ? resolve(first) : resolve(cwd, first)) === resolve(script);
}

/** The limit that stops the item, and whether a person was already asked about it. */
function limitOf(cached: CachedItem, now: Date): { kind: LimitKind; asked: boolean } | undefined {
  const blocked = openBlock(cached.item)?.limit;
  if (blocked) return { kind: blocked, asked: true };
  const kind = exhausted(usageOf(cached.item, now), allowanceOf(cached.item, cached.limits));
  return kind && { kind, asked: false };
}

export interface HookSituation {
  now: Date;
  /** The copy of the run of the item the session's branch is for. Undefined on any other branch, or with no run. */
  cached: CachedItem | undefined;
  /** The CLI that is answering, which a session may still run at a limit. */
  script: string;
  cwd: string;
}

/**
 * The answer to print, in the shape Claude Code and Codex CLI read. Undefined when there is nothing
 * to say, which is every session that isn't building an item.
 */
export function hookAnswer(event: HookEvent, situation: HookSituation): object | undefined {
  const { cached, now } = situation;
  if (!cached) return undefined;
  const { item } = cached;
  if (item.endedAt !== undefined || (item.outcome !== undefined && item.outcome !== "blocked")) return undefined;
  const id = item.item;
  const allowance = allowanceOf(item, cached.limits);
  const limit = limitOf(cached, now);
  const words = limit && limitWords(limit.kind, allowance);
  // Spelled out as a command the refusal lets through: `hum` alone isn't on every session's PATH.
  const hum = `node "${situation.script}"`;
  const stopped = !limit
    ? undefined
    : limit.asked
      ? `${id} reached its limit of ${words} and is blocked until a person answers. Only Hum's own commands run until then: \`${hum} item start ${id}\` shows the answer once it is there.`
      : `${id} has reached its limit of ${words}. Only Hum's own commands run from here: \`${hum} item block ${id} --reason "<where the work stands>"\` records where it stopped and asks a person.`;

  if (event.hook_event_name === "PreToolUse") {
    if (stopped === undefined) return undefined;
    const command = event.tool_input?.command;
    const allowed =
      event.tool_name === "Bash" && command !== undefined && onlyCallsHum(command, situation.script, situation.cwd);
    if (allowed) return undefined;
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: stopped,
      },
    };
  }
  const budget = budgetLine(id, usageOf(item, now), allowance);
  return {
    hookSpecificOutput: {
      hookEventName: event.hook_event_name,
      additionalContext: stopped === undefined ? budget : `${budget}\n${stopped}`,
    },
  };
}

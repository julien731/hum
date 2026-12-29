// What each agent tool printed during the spike on headless runs, shortened as the plan records it.

const lines = (...events: object[]) => `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;

export const CLAUDE_CODE = {
  passed: `${JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "The word is hum.",
    structured_output: null,
    duration_ms: 4161,
    num_turns: 5,
    total_cost_usd: 0.00053728,
    session_id: "0b1c",
    terminal_reason: "completed",
    usage: { input_tokens: 8, cache_creation_input_tokens: 499, cache_read_input_tokens: 20768, output_tokens: 458 },
    modelUsage: { "claude-haiku-5-5": { costUSD: 0.00053728, costBasis: "list" } },
  })}\n`,
  noSuchModel: `${JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: true,
    api_error_status: 404,
    terminal_reason: "api_error",
    total_cost_usd: 0,
    result: "There's an issue with the selected model (no-such-model-xyz).",
  })}\n`,
  overBudget: `${JSON.stringify({
    type: "result",
    subtype: "error_max_budget_usd",
    is_error: true,
    errors: ["Reached maximum budget ($0.0001)"],
    total_cost_usd: 0.00072483,
    terminal_reason: "budget_exhausted",
  })}\n`,
};

export const CODEX = {
  passed: lines(
    { type: "thread.started", thread_id: "019b" },
    { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "Reading the file." } },
    { type: "item.completed", item: { id: "item_1", type: "command_execution", command: "cat word.txt" } },
    {
      type: "item.completed",
      item: { id: "item_2", type: "agent_message", text: "The word is hum.", phase: "final_answer" },
    },
    {
      type: "turn.completed",
      usage: {
        input_tokens: 38790,
        cached_input_tokens: 25744,
        cache_write_input_tokens: 0,
        output_tokens: 139,
        reasoning_output_tokens: 0,
      },
    },
  ),
  noSuchModel: lines(
    { type: "thread.started", thread_id: "019b" },
    { type: "error", message: "The 'no-such-model-xyz' model is not supported." },
    { type: "turn.failed", error: { message: "The 'no-such-model-xyz' model is not supported." } },
  ),
  stopped: lines(
    { type: "thread.started", thread_id: "019b" },
    { type: "item.started", item: { id: "item_0", type: "command_execution", command: "sleep 90" } },
  ),
};

const step = (reason: string, cost: number, tokens: object) => ({
  type: "step_finish",
  timestamp: 1765791000000,
  sessionID: "ses_1",
  part: { type: "step-finish", reason, cost, tokens },
});

const text = (said: string) => ({
  type: "text",
  timestamp: 1765791000000,
  sessionID: "ses_1",
  part: { type: "text", text: said },
});

export const OPENCODE = {
  free: lines(
    { type: "step_start", timestamp: 1765791000000, sessionID: "ses_1", part: { type: "step-start" } },
    text("The word is hum."),
    step("stop", 0, { input: 255, output: 57, reasoning: 0, cache: { read: 11520, write: 0 } }),
  ),
  throughOpenRouter: lines(
    { type: "step_start", timestamp: 1765791000000, sessionID: "ses_1", part: { type: "step-start" } },
    text("I'll read the file."),
    step("tool-calls", 0.00023495, { input: 1163, output: 47, reasoning: 74, cache: { read: 0, write: 0 } }),
    { type: "step_start", timestamp: 1765791000000, sessionID: "ses_1", part: { type: "step-start" } },
    text("The word "),
    text("is hum."),
    step("stop", 0.00015071, { input: 201, output: 84, reasoning: 88, cache: { read: 1152, write: 0 } }),
  ),
  noSuchModel: lines({
    type: "error",
    timestamp: 1765791000000,
    sessionID: "ses_1",
    error: { type: "provider.no-route", message: "Model unavailable: opencode/no-such-model-xyz" },
  }),
  stopped: lines(
    { type: "step_start", timestamp: 1765791000000, sessionID: "ses_1", part: { type: "step-start" } },
    text("I'll wait for the command."),
    step("tool-calls", 0.00023495, { input: 1163, output: 47, reasoning: 74, cache: { read: 0, write: 0 } }),
    { type: "step_start", timestamp: 1765791000000, sessionID: "ses_1", part: { type: "step-start" } },
  ),
};

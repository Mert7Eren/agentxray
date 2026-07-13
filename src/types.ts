/**
 * Normalized event model. Adapters (Claude Code today, others later)
 * parse their native format into these events; everything downstream
 * (stats, timeline, anomaly detection) only sees this model.
 */

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Input summary (e.g. the bash command or file path), truncated. */
  inputPreview: string;
  /** Filled when the matching tool_result is seen. */
  resultChars: number | null;
  isError: boolean;
  timestamp: Date;
}

export type EventKind = "user" | "assistant" | "system";

export interface AgentEvent {
  kind: EventKind;
  timestamp: Date;
  model: string | null;
  usage: TokenUsage | null;
  toolCalls: ToolCall[];
  /** Text/thinking length in characters (not tokens) — cheap size signal. */
  textChars: number;
  hasThinking: boolean;
}

export interface Session {
  source: string;
  sessionId: string | null;
  events: AgentEvent[];
  /** Lines that failed to parse — reported, never silently dropped. */
  skippedLines: number;
}

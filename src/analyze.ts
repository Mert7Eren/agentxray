import type { Session, ToolCall, TokenUsage } from "./types.js";
import { estimateCost, type CostResult } from "./pricing.js";

export interface ToolStats {
  name: string;
  calls: number;
  errors: number;
  totalResultChars: number;
}

export interface RepeatedCall {
  name: string;
  inputPreview: string;
  count: number;
  /** Max occurrences within LOOP_WINDOW_MS — the actual loop signal. */
  burstCount: number;
}

/**
 * Loop heuristic window. Identical calls spread over a long session are
 * normal iteration (editing the same doc all day); the loop smell is the
 * same call repeating within a short span.
 */
const LOOP_WINDOW_MS = 10 * 60 * 1000;
const LOOP_THRESHOLD = 3;

/**
 * A transcript can be resumed hours or days later, so first-to-last wall clock
 * badly overstates how long the agent actually ran — measured across 55 real
 * sessions it was 42× too high. A gap longer than this is the human being away,
 * not the agent working, so it is excluded from activeMs.
 */
const IDLE_GAP_MS = 5 * 60 * 1000;

export interface SessionStats {
  events: number;
  assistantTurns: number;
  /** First event to last. Includes time the session sat idle between resumes. */
  durationMs: number | null;
  /** Sum of gaps shorter than IDLE_GAP_MS — what the agent actually spent working. */
  activeMs: number | null;
  tokens: TokenUsage & { input: number };
  cacheHitRatio: number;
  models: Record<string, number>;
  perModelTokens: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>;
  cost: CostResult;
  tools: ToolStats[];
  repeatedCalls: RepeatedCall[];
  skippedLines: number;
}

function maxWithinWindow(timestamps: number[]): number {
  const sorted = [...timestamps].sort((a, b) => a - b);
  let best = 0;
  let lo = 0;
  for (let hi = 0; hi < sorted.length; hi++) {
    while (sorted[hi] - sorted[lo] > LOOP_WINDOW_MS) lo++;
    best = Math.max(best, hi - lo + 1);
  }
  return best;
}

export function analyze(session: Session): SessionStats {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const models: Record<string, number> = {};
  const perModelTokens: SessionStats["perModelTokens"] = {};
  const toolMap = new Map<string, ToolStats>();
  const callOccurrences = new Map<string, { name: string; inputPreview: string; times: number[] }>();
  let assistantTurns = 0;

  const allCalls: ToolCall[] = [];
  for (const e of session.events) {
    if (e.kind === "assistant") assistantTurns++;
    if (e.usage) {
      tokens.input += e.usage.input;
      tokens.output += e.usage.output;
      tokens.cacheRead += e.usage.cacheRead;
      tokens.cacheWrite += e.usage.cacheWrite;
      if (e.model) {
        const m = (perModelTokens[e.model] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
        m.input += e.usage.input;
        m.output += e.usage.output;
        m.cacheRead += e.usage.cacheRead;
        m.cacheWrite += e.usage.cacheWrite;
      }
    }
    if (e.model) models[e.model] = (models[e.model] ?? 0) + 1;
    allCalls.push(...e.toolCalls);
  }

  for (const call of allCalls) {
    const t = toolMap.get(call.name) ?? { name: call.name, calls: 0, errors: 0, totalResultChars: 0 };
    t.calls++;
    if (call.isError) t.errors++;
    t.totalResultChars += call.resultChars ?? 0;
    toolMap.set(call.name, t);

    const key = `${call.name} ${call.inputPreview}`;
    const r = callOccurrences.get(key) ?? { name: call.name, inputPreview: call.inputPreview, times: [] };
    r.times.push(call.timestamp.getTime());
    callOccurrences.set(key, r);
  }

  const repeatedCalls: RepeatedCall[] = [...callOccurrences.values()]
    .map((r) => ({
      name: r.name,
      inputPreview: r.inputPreview,
      count: r.times.length,
      burstCount: maxWithinWindow(r.times),
    }))
    .filter((r) => r.burstCount >= LOOP_THRESHOLD)
    .sort((a, b) => b.burstCount - a.burstCount);

  const timestamps = session.events.map((e) => e.timestamp.getTime()).filter((t) => t > 0);
  const durationMs = timestamps.length >= 2 ? Math.max(...timestamps) - Math.min(...timestamps) : null;

  let activeMs: number | null = null;
  if (timestamps.length >= 2) {
    const sorted = [...timestamps].sort((a, b) => a - b);
    activeMs = 0;
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i] - sorted[i - 1];
      if (gap <= IDLE_GAP_MS) activeMs += gap;
    }
  }
  const denominator = tokens.input + tokens.cacheRead;

  return {
    events: session.events.length,
    assistantTurns,
    durationMs,
    activeMs,
    tokens,
    cacheHitRatio: denominator > 0 ? tokens.cacheRead / denominator : 0,
    models,
    perModelTokens,
    cost: estimateCost(perModelTokens),
    tools: [...toolMap.values()].sort((a, b) => b.calls - a.calls),
    repeatedCalls,
    skippedLines: session.skippedLines,
  };
}

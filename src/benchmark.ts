/**
 * Aggregate agentxray's findings across a whole directory of transcripts.
 *
 * This is what produced the figures in docs/BENCHMARK.md. It exists so the
 * numbers in the README are checkable: run it on your own sessions and see
 * whether they hold.
 *
 * Aggregates only — no file path, prompt or tool input is printed or written.
 */
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { homedir } from "node:os";
import { parseClaudeCode } from "./adapters/claude-code.js";
import { analyze } from "./analyze.js";

/** Sessions below this are agent scratch runs, not real work — they'd skew every average. */
const MIN_EVENTS = 20;

/** Below this, the agent is re-sending context it already paid to cache. */
const HEALTHY_CACHE_HIT = 0.8;

export function defaultTranscriptDir(): string {
  return join(homedir(), ".claude", "projects");
}

async function* walk(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && e.name.endsWith(".jsonl")) yield p;
  }
}

const pct = (a: number, b: number) => (b > 0 ? +((a / b) * 100).toFixed(1) : 0);

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface BenchmarkResult {
  scanned: {
    files: number;
    sessionsAnalyzed: number;
    skippedTooSmall: number;
    skippedUnparseable: number;
    minEvents: number;
    megabytes: number;
    unparsedLines: number;
    /** Distinct project directories the sessions came from. */
    projects: number;
    /** ISO dates of the earliest and latest event, or null if undated. */
    firstSession: string | null;
    lastSession: string | null;
    spanDays: number | null;
  };
  volume: { events: number; assistantTurns: number; activeHours: number; wallClockHours: number; toolCalls: number };
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  cost: { totalUsd: number; medianSessionUsd: number; maxSessionUsd: number; unpricedModels: string[] };
  findings: {
    failedToolCalls: number;
    failedToolCallPct: number;
    sessionsWithFailures: number;
    sessionsWithFailuresPct: number;
    repeatedCalls: number;
    repeatedCallPct: number;
    sessionsWithRepeats: number;
    sessionsWithRepeatsPct: number;
    lowCacheSessions: number;
    lowCacheSessionsPct: number;
    lowCacheSpendUsd: number;
    cacheHitRatioPct: number;
  };
}

export async function runBenchmark(root: string): Promise<BenchmarkResult> {
  let files = 0, sessions = 0, skippedSmall = 0, skippedUnparsed = 0;
  let events = 0, assistantTurns = 0, bytes = 0, activeMs = 0, wallMs = 0, unparsedLines = 0;
  let toolCalls = 0, toolErrors = 0, repeated = 0;
  let sessionsWithErrors = 0, sessionsWithRepeats = 0, lowCacheSessions = 0, lowCacheCost = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const perSessionCost: number[] = [];
  const unpriced = new Set<string>();
  const projects = new Set<string>();
  let cost = 0;
  let earliest = Infinity;
  let latest = -Infinity;

  for await (const file of walk(root)) {
    files++;
    let session;
    try {
      session = await parseClaudeCode(file);
    } catch {
      skippedUnparsed++;
      continue;
    }
    if (session.events.length < MIN_EVENTS) {
      skippedSmall++;
      continue;
    }

    const s = analyze(session);
    sessions++;
    bytes += (await stat(file)).size;

    // Top-level folder under the transcript root is one project.
    const rel = relative(root, file).split(sep)[0];
    if (rel) projects.add(rel);

    for (const e of session.events) {
      const t = e.timestamp.getTime();
      if (t > 0) {
        if (t < earliest) earliest = t;
        if (t > latest) latest = t;
      }
    }
    events += s.events;
    assistantTurns += s.assistantTurns;
    activeMs += s.activeMs ?? 0;
    wallMs += s.durationMs ?? 0;
    unparsedLines += s.skippedLines;

    tokens.input += s.tokens.input;
    tokens.output += s.tokens.output;
    tokens.cacheRead += s.tokens.cacheRead;
    tokens.cacheWrite += s.tokens.cacheWrite;

    cost += s.cost.usd;
    perSessionCost.push(s.cost.usd);
    for (const m of s.cost.unknownModels) unpriced.add(m);

    let calls = 0, errors = 0;
    for (const t of s.tools) {
      calls += t.calls;
      errors += t.errors;
    }
    toolCalls += calls;
    toolErrors += errors;
    if (errors > 0) sessionsWithErrors++;

    // A burst of N identical calls inside the loop window means N-1 were repeats.
    repeated += s.repeatedCalls.reduce((sum, r) => sum + (r.burstCount - 1), 0);
    if (s.repeatedCalls.length > 0) sessionsWithRepeats++;

    if (s.cacheHitRatio < HEALTHY_CACHE_HIT) {
      lowCacheSessions++;
      lowCacheCost += s.cost.usd;
    }
  }

  return {
    scanned: {
      files,
      sessionsAnalyzed: sessions,
      skippedTooSmall: skippedSmall,
      skippedUnparseable: skippedUnparsed,
      minEvents: MIN_EVENTS,
      megabytes: +(bytes / 1048576).toFixed(1),
      unparsedLines,
      projects: projects.size,
      firstSession: Number.isFinite(earliest) ? new Date(earliest).toISOString().slice(0, 10) : null,
      lastSession: Number.isFinite(latest) ? new Date(latest).toISOString().slice(0, 10) : null,
      spanDays: Number.isFinite(earliest) && Number.isFinite(latest)
        ? Math.round((latest - earliest) / 86400000)
        : null,
    },
    volume: {
      events,
      assistantTurns,
      activeHours: +(activeMs / 3600000).toFixed(1),
      wallClockHours: +(wallMs / 3600000).toFixed(1),
      toolCalls,
    },
    tokens,
    cost: {
      totalUsd: +cost.toFixed(2),
      medianSessionUsd: +median(perSessionCost).toFixed(4),
      maxSessionUsd: +Math.max(0, ...perSessionCost).toFixed(2),
      unpricedModels: [...unpriced],
    },
    findings: {
      failedToolCalls: toolErrors,
      failedToolCallPct: pct(toolErrors, toolCalls),
      sessionsWithFailures: sessionsWithErrors,
      sessionsWithFailuresPct: pct(sessionsWithErrors, sessions),
      repeatedCalls: repeated,
      repeatedCallPct: pct(repeated, toolCalls),
      sessionsWithRepeats,
      sessionsWithRepeatsPct: pct(sessionsWithRepeats, sessions),
      lowCacheSessions,
      lowCacheSessionsPct: pct(lowCacheSessions, sessions),
      lowCacheSpendUsd: +lowCacheCost.toFixed(2),
      cacheHitRatioPct: pct(tokens.cacheRead, tokens.input + tokens.cacheRead),
    },
  };
}

export function renderBenchmark(r: BenchmarkResult, root: string): string {
  const n = (x: number) => x.toLocaleString("en-US");
  if (r.scanned.sessionsAnalyzed === 0) {
    return `agentxray benchmark — no sessions found under ${root}
${r.scanned.files} .jsonl file(s) scanned, ${n(r.scanned.skippedTooSmall)} under ${r.scanned.minEvents} events.
Point it at a transcript directory: agentxray benchmark <dir>`;
  }
  const span = r.scanned.firstSession && r.scanned.lastSession
    ? `\n  spanning ${r.scanned.firstSession} → ${r.scanned.lastSession} (${n(r.scanned.spanDays ?? 0)} days) across ${n(r.scanned.projects)} projects`
    : "";
  return `agentxray benchmark — ${root}
  ${n(r.scanned.sessionsAnalyzed)} sessions analyzed (${n(r.scanned.files)} files scanned, ${r.scanned.megabytes} MB)
  skipped: ${n(r.scanned.skippedTooSmall)} under ${r.scanned.minEvents} events, ${n(r.scanned.skippedUnparseable)} unparseable${span}

volume
  events              ${n(r.volume.events)}
  assistant turns     ${n(r.volume.assistantTurns)}
  tool calls          ${n(r.volume.toolCalls)}
  active agent hours  ${r.volume.activeHours}   (${n(r.volume.wallClockHours)} h wall clock, idle excluded)

spend
  total               $${r.cost.totalUsd}
  median session      $${r.cost.medianSessionUsd}
  most expensive      $${r.cost.maxSessionUsd}${r.cost.unpricedModels.length > 0 ? `\n  unpriced models     ${r.cost.unpricedModels.join(", ")} (excluded)` : ""}

what agentxray found
  failed tool calls   ${n(r.findings.failedToolCalls)}  (${r.findings.failedToolCallPct}% of all calls)
                      in ${r.findings.sessionsWithFailuresPct}% of sessions
  repeated calls      ${n(r.findings.repeatedCalls)}  (${r.findings.repeatedCallPct}% of all calls)
                      in ${r.findings.sessionsWithRepeatsPct}% of sessions
  cache hit ratio     ${r.findings.cacheHitRatioPct}%
  low-cache sessions  ${n(r.findings.lowCacheSessions)}  ($${r.findings.lowCacheSpendUsd} spent below ${HEALTHY_CACHE_HIT * 100}% cache hit)

Compare with docs/BENCHMARK.md. If your numbers differ a lot, that's worth an issue.`;
}

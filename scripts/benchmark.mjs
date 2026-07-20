#!/usr/bin/env node
/**
 * Runs agentxray over a directory of Claude Code transcripts and prints
 * aggregate waste numbers. This is the script behind the figures in
 * docs/BENCHMARK.md — run it on your own sessions and compare.
 *
 *   node scripts/benchmark.mjs [transcriptDir] [--json]
 *
 * Defaults to ~/.claude/projects. Output is aggregate only: no file paths,
 * no prompts, no tool inputs are printed or written anywhere.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { parseClaudeCode } from "../dist/adapters/claude-code.js";
import { analyze } from "../dist/analyze.js";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const root = args.find((a) => !a.startsWith("--")) ?? join(homedir(), ".claude", "projects");

async function* walk(dir) {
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

/** Sessions below this are agent scratch runs, not real work — they'd skew the averages. */
const MIN_EVENTS = 20;

/**
 * A transcript can be resumed days later, so first-to-last wall clock badly
 * overstates how long the agent actually ran. Gaps longer than this are the
 * human being away, not the agent working, and are excluded.
 */
const IDLE_GAP_MS = 5 * 60 * 1000;

function activeMs(session) {
  const ts = session.events
    .map((e) => e.timestamp.getTime())
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < ts.length; i++) {
    const gap = ts[i] - ts[i - 1];
    if (gap <= IDLE_GAP_MS) total += gap;
  }
  return total;
}

const agg = {
  filesSeen: 0,
  sessions: 0,
  skippedSmall: 0,
  skippedUnparsed: 0,
  events: 0,
  assistantTurns: 0,
  bytes: 0,
  durationMs: 0,
  wallClockMs: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  cost: 0,
  toolCalls: 0,
  toolErrors: 0,
  errorResultChars: 0,
  loopBurstCalls: 0,
  sessionsWithLoops: 0,
  sessionsWithErrors: 0,
  lowCacheSessions: 0,
  lowCacheCost: 0,
  skippedLines: 0,
  perSessionCost: [],
  unknownModels: new Set(),
};

for await (const file of walk(root)) {
  agg.filesSeen++;
  let session;
  try {
    session = await parseClaudeCode(file);
  } catch {
    agg.skippedUnparsed++;
    continue;
  }
  if (session.events.length < MIN_EVENTS) {
    agg.skippedSmall++;
    continue;
  }

  const s = analyze(session);
  agg.sessions++;
  agg.bytes += (await stat(file)).size;
  agg.events += s.events;
  agg.assistantTurns += s.assistantTurns;
  agg.durationMs += activeMs(session);
  agg.wallClockMs += s.durationMs ?? 0;
  agg.skippedLines += s.skippedLines;

  for (const k of ["input", "output", "cacheRead", "cacheWrite"]) agg.tokens[k] += s.tokens[k];
  agg.cost += s.cost.usd;
  agg.perSessionCost.push(s.cost.usd);
  for (const m of s.cost.unknownModels) agg.unknownModels.add(m);

  let calls = 0;
  let errors = 0;
  for (const t of s.tools) {
    calls += t.calls;
    errors += t.errors;
    if (t.errors > 0) agg.errorResultChars += Math.round((t.totalResultChars / t.calls) * t.errors);
  }
  agg.toolCalls += calls;
  agg.toolErrors += errors;
  if (errors > 0) agg.sessionsWithErrors++;

  // A burst of N identical calls in 10 min means N-1 were redundant.
  const redundant = s.repeatedCalls.reduce((sum, r) => sum + (r.burstCount - 1), 0);
  agg.loopBurstCalls += redundant;
  if (s.repeatedCalls.length > 0) agg.sessionsWithLoops++;

  // Cache hit below 80% means the agent is re-sending context it already paid for.
  if (s.cacheHitRatio < 0.8) {
    agg.lowCacheSessions++;
    agg.lowCacheCost += s.cost.usd;
  }
}

const pct = (a, b) => (b > 0 ? (a / b) * 100 : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const result = {
  scanned: {
    files: agg.filesSeen,
    sessionsAnalyzed: agg.sessions,
    skippedTooSmall: agg.skippedSmall,
    skippedUnparseable: agg.skippedUnparsed,
    minEvents: MIN_EVENTS,
    megabytes: +(agg.bytes / 1048576).toFixed(1),
    unparsedLines: agg.skippedLines,
  },
  volume: {
    events: agg.events,
    assistantTurns: agg.assistantTurns,
    activeHours: +(agg.durationMs / 3600000).toFixed(1),
    wallClockHours: +(agg.wallClockMs / 3600000).toFixed(1),
    toolCalls: agg.toolCalls,
  },
  tokens: agg.tokens,
  cost: {
    totalUsd: +agg.cost.toFixed(2),
    medianSessionUsd: +median(agg.perSessionCost).toFixed(4),
    maxSessionUsd: +Math.max(0, ...agg.perSessionCost).toFixed(2),
    // Tokens from these models are excluded from totalUsd — we never guess a price.
    unpricedModels: [...agg.unknownModels],
  },
  findings: {
    failedToolCalls: agg.toolErrors,
    failedToolCallPct: +pct(agg.toolErrors, agg.toolCalls).toFixed(1),
    sessionsWithFailures: agg.sessionsWithErrors,
    sessionsWithFailuresPct: +pct(agg.sessionsWithErrors, agg.sessions).toFixed(1),
    redundantLoopCalls: agg.loopBurstCalls,
    redundantLoopCallPct: +pct(agg.loopBurstCalls, agg.toolCalls).toFixed(1),
    sessionsWithLoops: agg.sessionsWithLoops,
    sessionsWithLoopsPct: +pct(agg.sessionsWithLoops, agg.sessions).toFixed(1),
    lowCacheSessions: agg.lowCacheSessions,
    lowCacheSessionsPct: +pct(agg.lowCacheSessions, agg.sessions).toFixed(1),
    lowCacheSpendUsd: +agg.lowCacheCost.toFixed(2),
    cacheHitRatioPct: +pct(agg.tokens.cacheRead, agg.tokens.input + agg.tokens.cacheRead).toFixed(1),
  },
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const n = (x) => x.toLocaleString("en-US");
const r = result;
console.log(`
agentxray benchmark
  ${n(r.scanned.sessionsAnalyzed)} sessions analyzed (${n(r.scanned.files)} files scanned, ${r.scanned.megabytes} MB)
  skipped: ${n(r.scanned.skippedTooSmall)} under ${r.scanned.minEvents} events, ${n(r.scanned.skippedUnparseable)} unparseable

volume
  events              ${n(r.volume.events)}
  assistant turns     ${n(r.volume.assistantTurns)}
  tool calls          ${n(r.volume.toolCalls)}
  active agent hours  ${r.volume.activeHours}   (${r.volume.wallClockHours} h wall clock, idle excluded)

spend
  total               $${r.cost.totalUsd}
  median session      $${r.cost.medianSessionUsd}
  most expensive      $${r.cost.maxSessionUsd}

what agentxray found
  failed tool calls   ${n(r.findings.failedToolCalls)}  (${r.findings.failedToolCallPct}% of all calls)
                      in ${r.findings.sessionsWithFailuresPct}% of sessions
  redundant loops     ${n(r.findings.redundantLoopCalls)}  (${r.findings.redundantLoopCallPct}% of all calls)
                      in ${r.findings.sessionsWithLoopsPct}% of sessions
  cache hit ratio     ${r.findings.cacheHitRatioPct}%
  low-cache sessions  ${n(r.findings.lowCacheSessions)}  ($${r.findings.lowCacheSpendUsd} spent below 80% cache hit)
`);

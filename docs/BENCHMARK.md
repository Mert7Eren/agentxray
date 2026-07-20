# Benchmark

What agentxray finds when you point it at real work.

Snapshot taken **2026-07-20** against one developer's Claude Code history.

## The dataset

| | |
|---|---|
| Transcript files scanned | 1,586 |
| Sessions analyzed | 56 |
| Distinct projects | 9 |
| Date range | 2026-06-30 → 2026-07-20 (20 days) |
| Skipped (under 20 events) | 1,530 |
| Failed to parse | 0 |
| Transcript volume | 104.2 MB |
| Events | 10,886 |
| Assistant turns | 6,235 |
| Tool calls | 2,992 |

The 1,530 skipped files are subagent scratch runs — a handful of events each. Including them would have inflated the session count and deflated every per-session average, so the script drops anything under 20 events. That threshold is a constant at the top of `scripts/benchmark.mjs`; change it and re-run if you disagree.

## Headline

**414 of 2,992 tool calls — 1 in 7 — were either a failure or a repeat.**

| Finding | Count | Share of calls | Sessions affected |
|---|---|---|---|
| Failed tool calls | 168 | 5.6% | 62.5% |
| Repeat calls within 10 min | 246 | 8.2% | 17.9% |

Failures are the more widespread problem: **almost two thirds of sessions contained at least one failed tool call.** Repeats are rarer but concentrated — when a session loops, it loops hard.

## Time: the number that surprised us

| Measure | Hours |
|---|---|
| Wall clock, first event to last | 1,455.1 |
| Active, idle gaps excluded | 35.6 |

A 41× gap. Transcripts get resumed days later, so first-to-last wall clock is nearly meaningless as a measure of agent work. The benchmark counts a gap as work only if it is under 5 minutes.

Writing this benchmark is what surfaced the problem: agentxray's own `stats` command was reporting the wall-clock figure and calling it session duration. **Fixed in v0.2.0** — `stats` now leads with active time and shows the span only when it differs:

```
session  2156 events, 1291 assistant turns, 6h 51m active (spanning 245h 18m)
```

## Tokens and spend

| | |
|---|---|
| Input | 1,579,883 |
| Output | 6,936,345 |
| Cache read | 783,886,381 |
| Cache write | 72,177,569 |
| Cache hit ratio | 99.8% |
| Total spend | $1,430.29 |
| Median session | $0.56 |
| Most expensive session | $397.85 |

The median session costs about half a dollar. One session cost $397.85 — **705× the median.** Averages hide this completely; that single session is 28% of all spend across 56 sessions.

Cost is computed from the price table in `src/pricing.ts`. Models with no entry are excluded rather than guessed — this run had none.

## How to read this honestly

Four caveats, because a benchmark you can't trust is worse than no benchmark:

1. **One machine, one developer.** These are the transcripts of a single person's work — 56 sessions across 9 projects over 20 days, so not one lucky snapshot, but still one person's habits. They are real, not synthetic. They are not a representative sample of how everyone uses coding agents, and nothing here should be read as an industry figure. Run it on yours; that is the entire point of shipping the command.
2. **"Repeat" is a heuristic, not proven waste.** The tool flags identical tool calls repeating 3+ times within a 10-minute window. Some of those are legitimate — re-reading a file after editing it is a repeat and is correct. Treat 8.2% as an upper bound on loop waste, not a verified figure.
3. **Failures are not all the agent's fault.** A failed tool call includes cases where the agent probed correctly and got a legitimate error. It measures friction, not incompetence.
4. **Prices change.** Spend figures are only as good as `src/pricing.ts` on the day you run it.

## Reproducing this

One command, no clone:

```bash
npx agentxray benchmark
```

It defaults to `~/.claude/projects`. Point it elsewhere with an argument, and add `--json` for machine-readable output:

```bash
npx agentxray benchmark /path/to/transcripts --json
```

It prints aggregates only. It never writes anything, and never outputs file paths, prompts, or tool inputs — your transcripts stay on your machine. Read [`src/benchmark.ts`](../src/benchmark.ts) before running it if you'd rather check that claim than take it.

Numbers will drift slightly between runs on an active machine, because Claude Code is appending to transcripts while you read this.

If your numbers differ a lot from these, that is the interesting result. Open an issue.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseClaudeCode } from "../adapters/claude-code.js";
import { analyze } from "../analyze.js";

// Fixtures live in src/ (tsc doesn't copy them to dist/)
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "test", "fixtures", "session.jsonl");

test("aggregates tokens across turns", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  assert.equal(stats.tokens.input, 1200 + 300 + 250 + 250 + 400);
  assert.equal(stats.tokens.output, 80 + 60 + 50 + 50 + 120);
  assert.ok(stats.cacheHitRatio > 0.9); // heavy cache reads in fixture
});

test("counts tool calls and errors per tool", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  const bash = stats.tools.find((t) => t.name === "Bash");
  assert.ok(bash);
  assert.equal(bash.calls, 3);
  assert.equal(bash.errors, 3);
});

test("flags identical calls repeated within a short window as loop smell", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  // `npm test` ran 3 times within one minute
  assert.equal(stats.repeatedCalls.length, 1);
  assert.equal(stats.repeatedCalls[0].burstCount, 3);
  assert.equal(stats.repeatedCalls[0].name, "Bash");
});

test("does NOT flag identical calls spread over hours (normal iteration)", () => {
  const events = [0, 1, 2, 3].map((h) => ({
    kind: "assistant" as const,
    timestamp: new Date(Date.UTC(2026, 0, 1, 9 + h, 0, 0)), // 1 hour apart
    model: "claude-sonnet-5",
    usage: null,
    toolCalls: [{
      id: `t${h}`,
      name: "Edit",
      inputPreview: "PLAN.md",
      resultChars: 10,
      isError: false,
      timestamp: new Date(Date.UTC(2026, 0, 1, 9 + h, 0, 0)),
    }],
    textChars: 0,
    hasThinking: false,
  }));
  const stats = analyze({ source: "x", sessionId: null, events, skippedLines: 0 });
  assert.equal(stats.repeatedCalls.length, 0);
});

test("estimates cost from per-model pricing", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  // fixture is all claude-sonnet-5: known price → positive cost, no unknowns
  assert.ok(stats.cost.usd > 0);
  assert.deepEqual(stats.cost.unknownModels, []);
});

test("computes session duration from timestamps", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  assert.equal(stats.durationMs, 90_000); // 10:00:00 → 10:01:30
});

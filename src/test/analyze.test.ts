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

test("flags repeated identical calls as loop smell", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  // `npm test` ran 3 times with identical input
  assert.equal(stats.repeatedCalls.length, 1);
  assert.equal(stats.repeatedCalls[0].count, 3);
  assert.equal(stats.repeatedCalls[0].name, "Bash");
});

test("computes session duration from timestamps", async () => {
  const stats = analyze(await parseClaudeCode(FIXTURE));
  assert.equal(stats.durationMs, 90_000); // 10:00:00 → 10:01:30
});

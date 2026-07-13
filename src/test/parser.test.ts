import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseClaudeCode } from "../adapters/claude-code.js";

// Fixtures live in src/ (tsc doesn't copy them to dist/)
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "test", "fixtures", "session.jsonl");

test("parses events and skips bookkeeping lines", async () => {
  const session = await parseClaudeCode(FIXTURE);
  // 10 user/assistant lines; ai-title + queue-operation excluded
  assert.equal(session.events.length, 10);
  assert.equal(session.sessionId, "fix-001");
});

test("reports unparseable lines instead of silently dropping", async () => {
  const session = await parseClaudeCode(FIXTURE);
  assert.equal(session.skippedLines, 1);
});

test("pairs tool_use with tool_result by id", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const calls = session.events.flatMap((e) => e.toolCalls);
  assert.equal(calls.length, 4);
  const read = calls.find((c) => c.name === "Read");
  assert.ok(read);
  assert.ok(read.resultChars !== null && read.resultChars > 0);
  const failing = calls.filter((c) => c.isError);
  assert.equal(failing.length, 3);
});

test("extracts token usage from assistant turns", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const withUsage = session.events.filter((e) => e.usage !== null);
  assert.equal(withUsage.length, 5);
  assert.equal(withUsage[0].usage!.input, 1200);
  assert.equal(withUsage[0].usage!.cacheRead, 8000);
});

test("detects thinking blocks and model", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const first = session.events.find((e) => e.kind === "assistant");
  assert.ok(first);
  assert.equal(first.hasThinking, true);
  assert.equal(first.model, "claude-sonnet-5");
});

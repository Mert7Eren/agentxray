import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseClaudeCode } from "../adapters/claude-code.js";
import { analyze } from "../analyze.js";
import { renderReport } from "../report.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "test", "fixtures", "session.jsonl");

test("renders a self-contained HTML report with no external assets", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const stats = analyze(session);
  const html = renderReport(session, stats, FIXTURE);

  assert.match(html, /<!doctype html>/);
  assert.match(html, /agentxray/);
  // No network dependency: no stylesheet/script pulled from a remote host.
  // (The footer's plain <a href> back to the repo is fine — it's not a resource load.)
  assert.doesNotMatch(html, /<link /);
  assert.doesNotMatch(html, /script src=/);
});

test("marks erroring tool calls distinctly from clean ones", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const stats = analyze(session);
  const html = renderReport(session, stats, FIXTURE);

  // Fixture: 3 failing Bash calls (also a loop burst, but error takes priority
  // in classify()) plus 1 clean Read.
  assert.match(html, /tick error/);
  assert.match(html, /tick clean/);
  assert.doesNotMatch(html, /tick loop/);
});

test("escapes tool input previews to avoid breaking the HTML", async () => {
  const session = await parseClaudeCode(FIXTURE);
  const stats = analyze(session);
  const html = renderReport(session, stats, FIXTURE);
  // Fixture previews are plain text; just confirm no raw unescaped angle brackets
  // sneak in from any preview field (would indicate a missing esc() call).
  assert.doesNotMatch(html, /title="[^"]*<[^"]*"/);
});

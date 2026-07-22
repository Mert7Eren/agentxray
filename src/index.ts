#!/usr/bin/env node
import { parseClaudeCode } from "./adapters/claude-code.js";
import { analyze } from "./analyze.js";
import { renderStats } from "./render.js";

const VERSION = "0.3.0";

const HELP = `agentxray ${VERSION} — DevTools for your AI agents

Usage:
  agentxray stats <transcript.jsonl>   Token, cost and tool-call breakdown
    --json                             Machine-readable output
  agentxray view <transcript.jsonl>    Timeline of messages and tool calls
    --limit <n>                        Max lines (default 200)
  agentxray report <transcript.jsonl>  Self-contained interactive HTML x-ray
    -o, --out <file>                   Output path (default agentxray-report.html)
  agentxray benchmark [dir]            Aggregate findings across every transcript
    --json                             Machine-readable output
  agentxray mcp                        Run as an MCP server (stdio) for Claude Code, Cursor, etc.
  agentxray --version | --help

Supported formats:
  Claude Code session transcripts (~/.claude/projects/**/*.jsonl)
`;

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case "stats": {
      const json = args.includes("--json");
      const file = args.find((a) => !a.startsWith("--"));
      if (!file) {
        console.error("Usage: agentxray stats <transcript.jsonl> [--json]");
        return 2;
      }
      const session = await parseClaudeCode(file);
      if (session.events.length === 0) {
        console.error(`No agent events found in ${file} — is this a Claude Code transcript?`);
        return 1;
      }
      const stats = analyze(session);
      console.log(json ? JSON.stringify(stats, null, 2) : renderStats(stats, file));
      return 0;
    }
    case "view": {
      const limitIdx = args.indexOf("--limit");
      const limit = limitIdx !== -1 ? Number(args[limitIdx + 1]) || 200 : 200;
      const file = args.find((a, i) => !a.startsWith("--") && (limitIdx === -1 || i !== limitIdx + 1));
      if (!file) {
        console.error("Usage: agentxray view <transcript.jsonl> [--limit <n>]");
        return 2;
      }
      const { renderTimeline } = await import("./view.js");
      const session = await parseClaudeCode(file);
      if (session.events.length === 0) {
        console.error(`No agent events found in ${file} — is this a Claude Code transcript?`);
        return 1;
      }
      console.log(renderTimeline(session, limit));
      return 0;
    }
    case "report": {
      const outIdx = args.findIndex((a) => a === "-o" || a === "--out");
      const out = outIdx !== -1 ? args[outIdx + 1] : "agentxray-report.html";
      const file = args.find((a, i) => !a.startsWith("-") && (outIdx === -1 || i !== outIdx + 1));
      if (!file) {
        console.error("Usage: agentxray report <transcript.jsonl> [-o out.html]");
        return 2;
      }
      const session = await parseClaudeCode(file);
      if (session.events.length === 0) {
        console.error(`No agent events found in ${file} — is this a Claude Code transcript?`);
        return 1;
      }
      const { renderReport } = await import("./report.js");
      const { writeFile } = await import("node:fs/promises");
      const stats = analyze(session);
      await writeFile(out, renderReport(session, stats, file), "utf8");
      console.error(`Wrote ${out} — open it in a browser.`);
      return 0;
    }
    case "benchmark": {
      const json = args.includes("--json");
      const { runBenchmark, renderBenchmark, defaultTranscriptDir } = await import("./benchmark.js");
      const root = args.find((a) => !a.startsWith("--")) ?? defaultTranscriptDir();
      const result = await runBenchmark(root);
      console.log(json ? JSON.stringify(result, null, 2) : renderBenchmark(result, root));
      return result.scanned.sessionsAnalyzed > 0 ? 0 : 1;
    }
    case "mcp": {
      const { startMcpServer } = await import("./mcp.js");
      await startMcpServer();
      // Keep the process alive; the stdio transport drives it from here.
      return new Promise(() => {});
    }
    case "--version":
    case "-v":
      console.log(VERSION);
      return 0;
    default:
      console.log(HELP);
      return cmd && cmd !== "--help" && cmd !== "-h" ? 2 : 0;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`error: ${err instanceof Error ? err.message : err}`);
    process.exit(2);
  },
);

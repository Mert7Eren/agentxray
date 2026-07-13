#!/usr/bin/env node
import { parseClaudeCode } from "./adapters/claude-code.js";
import { analyze } from "./analyze.js";
import { renderStats } from "./render.js";

const VERSION = "0.1.0";

const HELP = `agentview ${VERSION} — DevTools for your AI agents

Usage:
  agentview stats <transcript.jsonl>   Token, cost and tool-call breakdown
    --json                             Machine-readable output
  agentview --version | --help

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
        console.error("Usage: agentview stats <transcript.jsonl> [--json]");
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

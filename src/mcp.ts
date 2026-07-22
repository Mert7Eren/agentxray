/**
 * agentxray as an MCP server — so the agent can inspect its own session
 * instead of a human running `agentxray stats` after the fact.
 *
 * Tools:
 *   analyze_session   Token/cost/tool breakdown for a transcript (defaults to
 *                      the most recently modified one on this machine).
 *   find_waste        Just the failed and repeated tool calls — the part of
 *                      `analyze_session` a human actually acts on.
 *   generate_report   Writes the self-contained HTML x-ray (see report.ts)
 *                      and returns its path.
 *
 * Stdio transport only — this runs locally, spawned by the calling agent
 * (Claude Code, Cursor, etc.), never over the network.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { parseClaudeCode } from "./adapters/claude-code.js";
import { analyze } from "./analyze.js";
import { renderReport } from "./report.js";

async function findMostRecentTranscript(): Promise<string | null> {
  const root = join(homedir(), ".claude", "projects");
  let best: string | null = null;
  let bestMtime = -Infinity;

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        const s = await stat(p);
        if (s.mtimeMs > bestMtime) {
          bestMtime = s.mtimeMs;
          best = p;
        }
      }
    }
  }

  await walk(root);
  return best;
}

async function resolveTranscript(path?: string): Promise<string> {
  if (path) return path;
  const found = await findMostRecentTranscript();
  if (!found) {
    throw new Error(
      "No transcript path given and none found under ~/.claude/projects — pass an explicit path.",
    );
  }
  return found;
}

const server = new McpServer({ name: "agentxray", version: "0.3.0" });

server.registerTool(
  "analyze_session",
  {
    description:
      "Token usage, cost, tool-call breakdown and cache-hit ratio for a Claude Code session transcript. " +
      "Defaults to the most recently modified transcript on this machine if no path is given.",
    inputSchema: {
      transcriptPath: z
        .string()
        .optional()
        .describe("Path to a .jsonl transcript. Omit to use the most recently modified one."),
    },
  },
  async ({ transcriptPath }) => {
    const file = await resolveTranscript(transcriptPath);
    const session = await parseClaudeCode(file);
    if (session.events.length === 0) {
      return {
        content: [{ type: "text", text: `No agent events found in ${file} — is this a Claude Code transcript?` }],
        isError: true,
      };
    }
    const stats = analyze(session);
    return { content: [{ type: "text", text: JSON.stringify({ file, ...stats }, null, 2) }] };
  },
);

server.registerTool(
  "find_waste",
  {
    description:
      "Failed tool calls and repeated-call bursts (loop smell) in a session — the actionable subset of " +
      "analyze_session. Use this to answer 'where did this session waste tokens or time?'",
    inputSchema: {
      transcriptPath: z
        .string()
        .optional()
        .describe("Path to a .jsonl transcript. Omit to use the most recently modified one."),
    },
  },
  async ({ transcriptPath }) => {
    const file = await resolveTranscript(transcriptPath);
    const session = await parseClaudeCode(file);
    if (session.events.length === 0) {
      return {
        content: [{ type: "text", text: `No agent events found in ${file} — is this a Claude Code transcript?` }],
        isError: true,
      };
    }
    const stats = analyze(session);
    const failedTools = stats.tools.filter((t) => t.errors > 0);
    const totalErrors = failedTools.reduce((n, t) => n + t.errors, 0);
    const totalCalls = stats.tools.reduce((n, t) => n + t.calls, 0);

    // A call that both failed and was part of a repeat burst is waste once,
    // not twice — count each tool call under at most one bucket (error wins).
    const loopKeys = new Set(stats.repeatedCalls.map((r) => `${r.name} ${r.inputPreview}`));
    let repeatedOnly = 0;
    for (const e of session.events) {
      for (const call of e.toolCalls) {
        if (call.isError) continue;
        if (loopKeys.has(`${call.name} ${call.inputPreview}`)) repeatedOnly++;
      }
    }
    const wastePct = totalCalls > 0 ? Math.round(((totalErrors + repeatedOnly) / totalCalls) * 100) : 0;

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              file,
              totalToolCalls: totalCalls,
              wastedCallsPct: wastePct,
              failedTools,
              repeatedCallBursts: stats.repeatedCalls,
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.registerTool(
  "generate_report",
  {
    description:
      "Write a self-contained interactive HTML x-ray of a session (timeline strip, tool breakdown, loop bursts) " +
      "and return the file path. Open it in a browser or attach it to a PR.",
    inputSchema: {
      transcriptPath: z
        .string()
        .optional()
        .describe("Path to a .jsonl transcript. Omit to use the most recently modified one."),
      outPath: z.string().optional().describe("Output HTML path. Defaults to agentxray-report.html in cwd."),
    },
  },
  async ({ transcriptPath, outPath }) => {
    const file = await resolveTranscript(transcriptPath);
    const session = await parseClaudeCode(file);
    if (session.events.length === 0) {
      return {
        content: [{ type: "text", text: `No agent events found in ${file} — is this a Claude Code transcript?` }],
        isError: true,
      };
    }
    const stats = analyze(session);
    const out = outPath ?? "agentxray-report.html";
    const { writeFile } = await import("node:fs/promises");
    await writeFile(out, renderReport(session, stats, file), "utf8");
    return { content: [{ type: "text", text: `Wrote ${out}` }] };
  },
);

export async function startMcpServer(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

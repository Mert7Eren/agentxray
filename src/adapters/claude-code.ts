import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import type { AgentEvent, Session, ToolCall, TokenUsage } from "../types.js";

/**
 * Adapter for Claude Code session transcripts (~/.claude/projects/**\/*.jsonl).
 *
 * Format notes (observed on Claude Code v2.x):
 * - One JSON object per line; `type` is user|assistant|system|<bookkeeping>.
 * - Assistant lines carry `message.usage` with input/output/cache token counts.
 * - tool_use blocks (assistant) pair with tool_result blocks (user) by id.
 * - Bookkeeping lines (queue-operation, ai-title, attachment, ...) are skipped.
 */

const EVENT_TYPES = new Set(["user", "assistant", "system"]);
const PREVIEW_LEN = 120;

function preview(input: unknown): string {
  if (input == null) return "";
  const obj = input as Record<string, unknown>;
  // The most informative field per common tool, else compact JSON.
  const best = obj.command ?? obj.file_path ?? obj.pattern ?? obj.url ?? obj.prompt ?? obj.query;
  const s = typeof best === "string" ? best : JSON.stringify(input);
  return s.length > PREVIEW_LEN ? s.slice(0, PREVIEW_LEN) + "…" : s;
}

function parseUsage(u: Record<string, unknown> | undefined): TokenUsage | null {
  if (!u) return null;
  return {
    input: Number(u.input_tokens ?? 0),
    output: Number(u.output_tokens ?? 0),
    cacheRead: Number(u.cache_read_input_tokens ?? 0),
    cacheWrite: Number(u.cache_creation_input_tokens ?? 0),
  };
}

function contentChars(block: Record<string, unknown>): number {
  const t = block.text ?? block.thinking;
  return typeof t === "string" ? t.length : 0;
}

function resultChars(block: Record<string, unknown>): number {
  const c = block.content;
  if (typeof c === "string") return c.length;
  if (Array.isArray(c)) {
    return c.reduce((n: number, b: Record<string, unknown>) => n + (typeof b.text === "string" ? b.text.length : 0), 0);
  }
  return 0;
}

export async function parseClaudeCode(file: string): Promise<Session> {
  const events: AgentEvent[] = [];
  const pendingTools = new Map<string, ToolCall>();
  let sessionId: string | null = null;
  let skippedLines = 0;

  const rl = createInterface({ input: createReadStream(file, "utf-8"), crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line.replace(/^﻿/, ""));
    } catch {
      skippedLines++;
      continue;
    }

    const type = obj.type as string;
    if (!EVENT_TYPES.has(type)) continue; // bookkeeping line, not an event

    sessionId ??= (obj.sessionId as string) ?? null;
    const timestamp = new Date((obj.timestamp as string) ?? 0);
    const message = obj.message as Record<string, unknown> | undefined;
    const content = message?.content;
    const blocks: Record<string, unknown>[] = Array.isArray(content)
      ? content
      : typeof content === "string"
        ? [{ type: "text", text: content }]
        : [];

    const toolCalls: ToolCall[] = [];
    let textChars = 0;
    let hasThinking = false;

    for (const block of blocks) {
      switch (block.type) {
        case "tool_use": {
          const call: ToolCall = {
            id: String(block.id ?? ""),
            name: String(block.name ?? "unknown"),
            inputPreview: preview(block.input),
            resultChars: null,
            isError: false,
            timestamp,
          };
          toolCalls.push(call);
          if (call.id) pendingTools.set(call.id, call);
          break;
        }
        case "tool_result": {
          const call = pendingTools.get(String(block.tool_use_id ?? ""));
          if (call) {
            call.resultChars = resultChars(block);
            call.isError = block.is_error === true;
            pendingTools.delete(call.id);
          }
          break;
        }
        case "thinking":
          hasThinking = true;
          textChars += contentChars(block);
          break;
        default:
          textChars += contentChars(block);
      }
    }

    events.push({
      kind: type as AgentEvent["kind"],
      timestamp,
      model: (message?.model as string) ?? null,
      usage: parseUsage(message?.usage as Record<string, unknown> | undefined),
      toolCalls,
      textChars,
      hasThinking,
    });
  }

  return { source: file, sessionId, events, skippedLines };
}

import type { Session } from "./types.js";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
};

const fmt = (n: number) => n.toLocaleString("en-US");

function hhmmss(d: Date): string {
  return d.toISOString().slice(11, 19);
}

/**
 * Plain timeline of the session — one line per meaningful moment.
 * Tool calls get their own lines so loops are visible at a glance.
 */
export function renderTimeline(session: Session, limit = 200): string {
  const lines: string[] = [
    c.bold(`agentview timeline — ${session.sessionId ?? session.source}`),
    c.dim("time      who        what"),
    "",
  ];

  let shown = 0;
  for (const e of session.events) {
    if (shown >= limit) {
      lines.push(c.dim(`… truncated (use --limit to see more)`));
      break;
    }
    const time = e.timestamp.getTime() > 0 ? hhmmss(e.timestamp) : "--:--:--";

    if (e.kind === "user" && e.toolCalls.length === 0 && e.textChars > 0) {
      lines.push(`${c.dim(time)}  ${c.cyan("user")}       ${c.dim(`message (${fmt(e.textChars)} chars)`)}`);
      shown++;
    }

    if (e.kind === "assistant") {
      const parts: string[] = [];
      if (e.hasThinking) parts.push("thinking");
      if (e.textChars > 0) parts.push(`text ${fmt(e.textChars)} chars`);
      if (e.usage) parts.push(c.dim(`${fmt(e.usage.output)} out tok`));
      if (parts.length > 0) {
        lines.push(`${c.dim(time)}  ${c.green("assistant")}  ${parts.join(", ")}`);
        shown++;
      }
    }

    for (const call of e.toolCalls) {
      const err = call.isError ? c.red(" ✗") : "";
      const result = call.resultChars !== null ? c.dim(` → ${fmt(call.resultChars)} chars`) : "";
      lines.push(`${c.dim(time)}  ${c.bold("tool")}       ${call.name}${err} ${c.dim(call.inputPreview)}${result}`);
      shown++;
    }
  }

  return lines.join("\n");
}

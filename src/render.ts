import type { SessionStats } from "./analyze.js";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
};

const fmt = (n: number) => n.toLocaleString("en-US");

function fmtDuration(ms: number | null): string {
  if (ms === null) return "unknown";
  const hr = Math.floor(ms / 3600000);
  const min = Math.floor((ms % 3600000) / 60000);
  const sec = Math.round((ms % 60000) / 1000);
  if (hr > 0) return `${hr}h ${min}m`;
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

/**
 * Report active time, not wall clock — a resumed transcript can span days while
 * the agent worked for minutes. The span is only worth showing when it differs
 * enough to be the thing the reader was about to misread.
 */
function fmtSessionTime(activeMs: number | null, durationMs: number | null): string {
  if (activeMs === null) return fmtDuration(durationMs);
  const active = `${fmtDuration(activeMs)} active`;
  if (durationMs !== null && durationMs > activeMs * 1.5) {
    return `${active} ${c.dim(`(spanning ${fmtDuration(durationMs)})`)}`;
  }
  return active;
}

export function renderStats(stats: SessionStats, source: string): string {
  const t = stats.tokens;
  const lines: string[] = [
    c.bold(`agentxray stats — ${source}`),
    "",
    `${c.bold("session")}  ${stats.events} events, ${stats.assistantTurns} assistant turns, ${fmtSessionTime(stats.activeMs, stats.durationMs)}`,
    `${c.bold("models")}   ${Object.entries(stats.models).map(([m, n]) => `${m} (${n})`).join(", ") || "none"}`,
    "",
    c.bold("tokens"),
    `  input        ${fmt(t.input).padStart(12)}`,
    `  output       ${fmt(t.output).padStart(12)}`,
    `  cache read   ${fmt(t.cacheRead).padStart(12)}`,
    `  cache write  ${fmt(t.cacheWrite).padStart(12)}`,
    `  cache hit    ${(stats.cacheHitRatio * 100).toFixed(1).padStart(11)}%  ${stats.cacheHitRatio > 0.8 ? c.green("(healthy)") : stats.cacheHitRatio > 0.5 ? c.yellow("(ok)") : c.red("(cold — costs add up)")}`,
    `  ${c.bold("est. cost")}  ${("$" + stats.cost.usd.toFixed(2)).padStart(12)}${stats.cost.unknownModels.length > 0 ? c.dim(`  (excl. unpriced: ${stats.cost.unknownModels.join(", ")})`) : ""}`,
    "",
    c.bold("tools"),
  ];

  if (stats.tools.length === 0) {
    lines.push(c.dim("  no tool calls"));
  }
  for (const tool of stats.tools.slice(0, 12)) {
    const err = tool.errors > 0 ? c.red(` ${tool.errors} errors`) : "";
    lines.push(`  ${tool.name.padEnd(22)} ${String(tool.calls).padStart(4)} calls${err}  ${c.dim(fmt(tool.totalResultChars) + " result chars")}`);
  }

  if (stats.repeatedCalls.length > 0) {
    lines.push("", c.bold(c.yellow("⚠ repeated calls (possible loops)")));
    for (const r of stats.repeatedCalls.slice(0, 5)) {
      lines.push(`  ${r.burstCount}× within 10min ${r.name}: ${c.dim(r.inputPreview)}`);
    }
  }

  if (stats.skippedLines > 0) {
    lines.push("", c.dim(`${stats.skippedLines} unparseable line(s) skipped`));
  }

  return lines.join("\n");
}

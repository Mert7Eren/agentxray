import type { Session, ToolCall } from "./types.js";
import type { SessionStats } from "./analyze.js";

/**
 * Self-contained interactive HTML report — the "x-ray" of a session.
 * One file, no external assets, no network. Open it in any browser or
 * embed the screenshot in a PR. Colors track the terminal output and the
 * README figures (GitHub-dark friendly).
 */

const COL = {
  bg: "#0d1117",
  panel: "#161b22",
  border: "#30363d",
  text: "#c9d1d9",
  dim: "#8b949e",
  clean: "#2dd4bf",
  error: "#f85149",
  loop: "#d29922",
  accent: "#58a6ff",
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

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type TickClass = "clean" | "error" | "loop";

interface Tick {
  cls: TickClass;
  name: string;
  preview: string;
  chars: number;
  time: string;
}

function classify(call: ToolCall, loopKeys: Set<string>): TickClass {
  if (call.isError) return "error";
  if (loopKeys.has(`${call.name} ${call.inputPreview}`)) return "loop";
  return "clean";
}

function hhmmss(d: Date): string {
  return d.getTime() > 0 ? d.toISOString().slice(11, 19) : "--:--:--";
}

export function renderReport(session: Session, stats: SessionStats, source: string): string {
  const loopKeys = new Set(stats.repeatedCalls.map((r) => `${r.name} ${r.inputPreview}`));

  const ticks: Tick[] = [];
  for (const e of session.events) {
    for (const call of e.toolCalls) {
      ticks.push({
        cls: classify(call, loopKeys),
        name: call.name,
        preview: call.inputPreview,
        chars: call.resultChars ?? 0,
        time: hhmmss(call.timestamp),
      });
    }
  }

  const totalCalls = ticks.length;
  const errorCalls = ticks.filter((t) => t.cls === "error").length;
  const loopCalls = ticks.filter((t) => t.cls === "loop").length;
  const cleanCalls = totalCalls - errorCalls - loopCalls;
  const wasteCalls = errorCalls + loopCalls;
  const wastePct = totalCalls > 0 ? Math.round((wasteCalls / totalCalls) * 100) : 0;

  const maxChars = Math.max(1, ...ticks.map((t) => t.chars));
  const tickHtml = ticks
    .map((t) => {
      const h = 8 + Math.round((t.chars / maxChars) * 40);
      const title = esc(`${t.time}  ${t.name}  ${t.preview}${t.chars ? `  → ${fmt(t.chars)} chars` : ""}`);
      return `<span class="tick ${t.cls}" style="height:${h}px" title="${title}"></span>`;
    })
    .join("");

  const maxToolCalls = Math.max(1, ...stats.tools.map((t) => t.calls));
  const toolRows = stats.tools
    .slice(0, 12)
    .map((t) => {
      const w = Math.round((t.calls / maxToolCalls) * 100);
      const errBadge = t.errors > 0 ? `<span class="err">${t.errors} err</span>` : "";
      return `<div class="toolrow">
        <div class="toolname">${esc(t.name)}</div>
        <div class="toolbar"><div class="toolfill" style="width:${w}%"></div></div>
        <div class="toolcount">${fmt(t.calls)} ${errBadge}</div>
      </div>`;
    })
    .join("");

  const loopRows = stats.repeatedCalls
    .slice(0, 8)
    .map(
      (r) =>
        `<div class="looprow"><span class="loopburst">${r.burstCount}×</span> <code>${esc(
          r.name,
        )}</code> <span class="looppreview">${esc(r.inputPreview)}</span> <span class="loopdim">(${fmt(
          r.count,
        )} total)</span></div>`,
    )
    .join("");

  const costStr = stats.cost.unknownModels.length
    ? `$${stats.cost.usd.toFixed(2)}<span class="sub">+ unpriced models</span>`
    : `$${stats.cost.usd.toFixed(2)}`;

  const wasteColor = wastePct >= 15 ? COL.error : wastePct >= 8 ? COL.loop : COL.clean;

  const cards = [
    { label: "tool calls", value: fmt(totalCalls) },
    { label: "active time", value: fmtDuration(stats.activeMs) },
    { label: "cost", value: costStr },
    {
      label: "wasted calls",
      value: `${wastePct}%<span class="sub">${fmt(wasteCalls)} of ${fmt(totalCalls)}</span>`,
      color: wasteColor,
    },
    {
      label: "cache hit",
      value: `${Math.round(stats.cacheHitRatio * 100)}%`,
    },
  ]
    .map(
      (c) =>
        `<div class="card"><div class="cval" ${
          c.color ? `style="color:${c.color}"` : ""
        }>${c.value}</div><div class="clabel">${c.label}</div></div>`,
    )
    .join("");

  const legendItems = [
    { cls: "clean", label: `${fmt(cleanCalls)} clean` },
    { cls: "loop", label: `${fmt(loopCalls)} repeated` },
    { cls: "error", label: `${fmt(errorCalls)} failed` },
  ]
    .map((l) => `<span class="leg"><span class="dot ${l.cls}"></span>${l.label}</span>`)
    .join("");

  const title = esc(session.sessionId ?? source);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agentxray — ${title}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: ${COL.bg}; color: ${COL.text};
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    padding: 32px 20px;
  }
  .wrap { max-width: 960px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 2px; letter-spacing: -0.01em; }
  h1 .x { color: ${COL.accent}; }
  .source { color: ${COL.dim}; font-size: 12px; margin-bottom: 24px; word-break: break-all; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: ${COL.dim};
       margin: 28px 0 12px; font-weight: 600; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
  .card { background: ${COL.panel}; border: 1px solid ${COL.border}; border-radius: 8px; padding: 14px 16px; }
  .cval { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; }
  .cval .sub { display: block; font-size: 11px; font-weight: 400; color: ${COL.dim}; margin-top: 2px; }
  .clabel { font-size: 12px; color: ${COL.dim}; margin-top: 4px; }
  .panel { background: ${COL.panel}; border: 1px solid ${COL.border}; border-radius: 8px; padding: 18px; }
  .strip { display: flex; align-items: flex-end; gap: 1px; height: 56px; overflow-x: auto;
           padding-bottom: 2px; }
  .tick { flex: 0 0 3px; min-width: 3px; border-radius: 1px; opacity: 0.9; }
  .tick.clean { background: ${COL.clean}; }
  .tick.loop { background: ${COL.loop}; }
  .tick.error { background: ${COL.error}; }
  .tick:hover { opacity: 1; outline: 1px solid #fff; }
  .legend { display: flex; gap: 18px; margin-top: 12px; font-size: 12px; color: ${COL.dim}; flex-wrap: wrap; }
  .leg { display: inline-flex; align-items: center; gap: 6px; }
  .dot { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
  .dot.clean { background: ${COL.clean}; } .dot.loop { background: ${COL.loop}; } .dot.error { background: ${COL.error}; }
  .toolrow { display: grid; grid-template-columns: 140px 1fr 90px; align-items: center; gap: 12px; margin: 7px 0; }
  .toolname { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .toolbar { background: #21262d; border-radius: 4px; height: 10px; overflow: hidden; }
  .toolfill { background: ${COL.accent}; height: 100%; }
  .toolcount { font-size: 12px; color: ${COL.dim}; text-align: right; }
  .toolcount .err { color: ${COL.error}; margin-left: 4px; }
  .looprow { font-size: 12px; margin: 6px 0; color: ${COL.text}; }
  .loopburst { color: ${COL.loop}; font-weight: 700; }
  .looprow code { color: ${COL.accent}; }
  .looppreview { color: ${COL.dim}; }
  .loopdim { color: ${COL.dim}; }
  .empty { color: ${COL.dim}; font-size: 13px; }
  footer { margin-top: 32px; color: ${COL.dim}; font-size: 11px; border-top: 1px solid ${COL.border}; padding-top: 12px; }
  footer a { color: ${COL.accent}; text-decoration: none; }
</style>
</head>
<body>
<div class="wrap">
  <h1>agentxray<span class="x">·</span>session x-ray</h1>
  <div class="source">${title}</div>

  <div class="cards">${cards}</div>

  <h2>The session, call by call</h2>
  <div class="panel">
    <div class="strip">${tickHtml || '<span class="empty">No tool calls in this session.</span>'}</div>
    <div class="legend">${legendItems}<span class="leg" style="margin-left:auto">bar height = result size</span></div>
  </div>

  <h2>Where the calls went</h2>
  <div class="panel">${toolRows || '<span class="empty">No tools recorded.</span>'}</div>

  <h2>Loops &amp; repeats ${loopRows ? "" : ""}</h2>
  <div class="panel">${loopRows || '<span class="empty">No repeated-call bursts detected. Clean run.</span>'}</div>

  <footer>
    Generated by <a href="https://github.com/mertdotdev/agentxray">agentxray</a> — DevTools for your AI agents.
    Everything above is computed locally; no prompts or tool inputs left this machine.
  </footer>
</div>
</body>
</html>
`;
}

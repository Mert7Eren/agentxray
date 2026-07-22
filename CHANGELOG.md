# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## [0.3.0] — 2026-07-22

### Added

- `agentxray mcp` — runs agentxray as an MCP server (stdio) so Claude Code,
  Cursor, or any MCP client can inspect the session that's still open,
  instead of a human running the CLI afterward. Three tools: `analyze_session`,
  `find_waste`, `generate_report`. All default to the most recently modified
  transcript on the machine when no path is given.
- `agentxray report <transcript.jsonl>` — writes a self-contained interactive
  HTML "x-ray" of a session: a call-by-call timeline strip (clean/repeated/
  failed, color-coded), a tool breakdown, and loop bursts. No server, no
  network, one file.

### Changed

- Two runtime dependencies added (`@modelcontextprotocol/sdk`, `zod`), needed
  only for `mcp`. `stats`, `view`, `report` and `benchmark` remain dependency-free
  at the code-path level.

## [0.2.1] — 2026-07-20

### Fixed

- README image paths were relative (`docs/waste.svg`, `docs/demo.gif`), so
  the benchmark figure and terminal demo did not render on the npm package
  page — the very hook that describes what the tool does. Rewritten to
  absolute GitHub raw URLs so both npmjs.com and GitHub show the images.

## [0.2.0] — 2026-07-20

### Added

- `agentxray benchmark [dir]` — runs agentxray across every transcript in a
  directory and prints aggregate findings, so the numbers in the README can be
  checked rather than trusted. Aggregates only: no file paths, prompts or tool
  inputs leave your machine. `--json` for machine-readable output.
- `docs/BENCHMARK.md` — results over 55 real sessions and 2,906 tool calls,
  with the method and its caveats written out.
- `SessionStats.activeMs` — time the agent actually spent working, defined as
  the sum of gaps shorter than five minutes.

### Fixed

- `stats` reported first-event-to-last-event wall clock as session duration.
  On a resumed transcript that is wildly wrong — across the benchmark set it
  overstated agent time by **42×** (1,454 h reported vs 34.9 h actual). `stats`
  now leads with active time and shows the span only when the two differ:

  ```
  session  2156 events, 1291 assistant turns, 6h 51m active (spanning 245h 18m)
  ```

  This was found by writing the benchmark, not by a bug report.

- Durations over an hour rendered as inflated minute counts (`14712m 0s`);
  they now render as `245h 18m`.

## [0.1.0]

Initial release: `stats` and `view` for Claude Code session transcripts.
Token, cost and tool-call breakdown, plus loop detection.

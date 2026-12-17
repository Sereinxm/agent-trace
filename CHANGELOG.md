# Changelog

All notable changes to AgentTrace are documented here.

## [0.1.0] - 2026-12-17

First public release.

### Added

- Local-first trajectory inspector for **pi** JSONL sessions and **opencode** SQLite databases.
- Timeline, virtualized trajectory ledger, inspector tabs, active-branch filtering, and subagent drilldown.
- Per-turn token usage, cache reads/writes, reasoning tokens, cost, and duration.
- Storage view split by data source:
  - **pi**: per-project/session sizes, top files, content preview, archive with audit manifest.
  - **opencode**: read-only per-project/session estimates, database/snapshot/log usage, content preview.
- Bounded session preview before archiving, with one-click jump to the full timeline.
- Dracula Colorful theme based on OpenIDEA's palette.
- Synthetic demo dataset (`npm run dev:demo`) for trying the app without real sessions.
- Bilingual README (English / 中文), GitHub Actions CI, MIT license.

[0.1.0]: https://github.com/Sereinxm/agent-trace/releases/tag/v0.1.0

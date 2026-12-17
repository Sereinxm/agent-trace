<div align="center">

# AgentTrace

**A local-first trajectory inspector for AI coding agents.**

Turn `pi` and `opencode` session logs into a fast, searchable timeline — thinking, tool calls, tokens, cost, latency, subagents, and disk usage. Everything stays on your machine.

[Quick start](#quick-start) · [Features](#features) · [Screenshots](#screenshots) · [中文说明](README.zh-CN.md)

[![CI](https://github.com/Sereinxm/agent-trace/actions/workflows/ci.yml/badge.svg)](https://github.com/Sereinxm/agent-trace/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Sereinxm/agent-trace?color=bd93f9&label=release)](https://github.com/Sereinxm/agent-trace/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vue.js&logoColor=white)](https://vuejs.org)

</div>

![AgentTrace trajectory view](docs/images/trajectory.png)

## Why AgentTrace

Coding agents leave behind more than chat: trees of turns, reasoning blocks, tool calls, retries, subagents, token usage, and a growing pile of JSONL and SQLite files. Reading that raw is slow, and a terminal screenshot cannot answer "where did the tokens go?"

AgentTrace is a read-only microscope for that data:

- **See the real branch.** `pi` sessions are trees. Abandoned branches are dimmed, and the active leaf path is what you inspect.
- **Debug tool loops.** Every call is paired with its result, error state, input, output, and estimated duration.
- **Follow subagents.** Drill into child sessions without losing your place in the parent trace.
- **Understand cost.** Per-turn tokens, cache reads and writes, reasoning tokens, elapsed time, and cost.
- **Clean up safely.** Inspect pi and opencode storage side by side, preview the opening messages of any session, and archive old pi sessions behind a two-step confirmation.
- **Stay private.** Localhost only. No telemetry, no upload, no account.

## Features

| Feature | What it does |
|---|---|
| **Dual data sources** | `pi` JSONL sessions and `opencode` SQLite, both read-only; the storage view follows the same global source switch |
| **Timeline + record table** | Overview timeline, virtualized turn ledger, and a detail inspector |
| **Deep inspection** | Thinking, tool I/O, Markdown, syntax-highlighted code, usage, finish reason |
| **Subagent drilldown** | Follow child sessions spawned by `subagent` tool calls |
| **Search & filters** | Session search, record search, kind filters, active-branch toggle |
| **Built for big traces** | Virtual scrolling keeps 10k+ records responsive |
| **Storage panel** | Per-project/session sizes for pi files and opencode SQLite, top files, content preview, pi archive with an audit manifest |
| **Dracula Colorful** | A tuned dark theme based on OpenIDEA's palette |

## Quick start

**Requirements:** Node.js **>= 24** (the opencode adapter uses the built-in `node:sqlite`).

```bash
git clone https://github.com/Sereinxm/agent-trace.git
cd agent-trace
npm install
npm run dev
```

Open <http://localhost:5173>. The API listens on `8787` and Vite proxies `/api` to it.

No sessions yet? Load the synthetic demo instead:

```bash
npm run dev:demo
```

The demo reads `demo/sessions/` and `demo/opencode.db`, and writes archives to `demo/archive/`; it never touches your real agent data.

## Screenshots

### Trajectory ledger + inspector

![Trajectory ledger](docs/images/trajectory.png)

### Session timeline

![Session timeline](docs/images/timeline.png)

### Storage preview before archiving

![Storage preview](docs/images/storage-preview.png)

### Storage view (opencode source)

![opencode storage](docs/images/opencode-storage.png)

## Data sources

| Source | Default path | Override | Notes |
|---|---|---|---|
| **pi** | `~/.pi/agent/sessions` | `PI_SESSIONS_DIR` | JSONL session files, active-branch aware |
| **opencode** | `~/.local/share/opencode/opencode.db` | `OPENCODE_DB` | SQLite opened read-only; storage estimates from message/part JSON bytes |
| **Archive** | `~/.pi/agent/archive/sessions` | `PI_ARCHIVE_DIR` | Move-only archive + `archive-manifest.jsonl` |
| **API port** | `8787` | `PORT` | Vite proxies `/api` in development |

## How it works

```mermaid
flowchart LR
  A["Browser<br/>Vue 3 + Astryx"] -->|"/api · localhost"| B["Express<br/>thin API"]
  B --> C["parse.ts<br/>pi JSONL → records"]
  B --> D["opencode.ts<br/>SQLite → records"]
  B --> E["storage.ts<br/>scan · archive"]
  C --> F["Session list · timeline · ledger · inspector"]
  D --> F
  E --> G["Storage panel"]
```

The backend is intentionally thin. All parsing and statistics live in testable pure functions under `server/`; HTTP handlers only do file reads, path checks, and JSON responses. The frontend receives typed records and only renders.

## Safety & privacy

- **Read-only by default.** Session files are never modified while browsing; the opencode database is opened read-only.
- **No outbound calls.** The app talks to its own localhost API. There is no telemetry or cloud dependency.
- **Safe Markdown.** Message Markdown is rendered by Astryx's safe renderer.
- **Path containment.** File reads and archive moves are constrained to the configured sessions directory.
- **Archive pi files, don't delete.** The archive endpoint moves `.jsonl` files, keeps the relative directory structure, writes an audit manifest, and skips files touched in the last 10 minutes.
- **opencode stays read-only.** The opencode storage tab only reads SQLite and the side directories; it never writes the database. Archiving currently applies to pi JSONL files only.
- **Bounded previews.** The pi preview reads at most 1 MB / 12 items; the opencode preview reads at most 24 messages / 12 items. Even a 90 MB session opens instantly; the full timeline is loaded only on demand.

## Development

```bash
npm run typecheck   # Vue + server type checks
npm test            # parser, opencode mapper, storage, virtual-window tests
npm run build       # typecheck + production bundle
```

CI runs all three on every push and pull request.

## Roadmap

- Codex CLI and DeepSeek Harness adapters
- Full-text search across every session
- Cross-session cost and token dashboard
- Export a trace to Markdown or JSON
- Safe opencode session archive/cleanup (export + verified SQLite cleanup)
- Light theme and English UI

> The UI is currently in Chinese. The data model is language-neutral, so localization is mostly a copy change.

## Contributing

Issues and pull requests are welcome. Good first issues are labeled in the tracker.

Before opening a PR:

1. Run `npm run typecheck`, `npm test`, and `npm run build`.
2. Never commit real agent sessions, API keys, or personal paths. Use the synthetic fixture in `demo/` for screenshots and bug reports.
3. Keep new parsers pure and covered by a fixture-based test.

If AgentTrace saves you time, star the repo and share it with your team — it helps more people find it.

## License

MIT © 2026 Serein. See [LICENSE](LICENSE).

## Acknowledgements

Built with [Vue 3](https://vuejs.org), [Vite](https://vite.dev), [Express](https://expressjs.com), and [Astryx](https://astryx-vue.pages.dev). Inspired by the trace views of `pi`, `opencode`, and DeepSeek Harness. Not affiliated with any of them.
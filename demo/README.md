# Synthetic demo sessions

These files are generated fixtures used by `npm run dev:demo` and the README
screenshots. They contain no real conversations.

- `sessions/` — synthetic pi JSONL sessions
- `opencode.db` — synthetic opencode SQLite database (session_v2 / session_message / session_part)
- `snapshot/`, `log/`, `shell/`, `tool-output/` — synthetic side directories for the opencode storage cards
- Project paths: `/demo/agent-trace` and `/demo/docs-site`
- Model: `deepseek-flash` via `newapi`
- Archive output: `demo/archive/`

The file names follow the same timestamp/session-id convention as `pi`, so the
regular parser, storage scanner, and archive endpoint exercise real code paths.
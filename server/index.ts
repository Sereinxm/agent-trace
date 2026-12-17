/**
 * Express 服务器 —— 唯一的运行时入口。
 *
 * 职责（刻意保持很薄）：
 * 1. 列出 sessions 目录下的所有会话（按项目分组）；
 * 2. 返回单个会话的完整轨迹详情；
 * 3. 生产模式下托管前端构建产物（dist/）。
 *
 * 所有「解析 / 统计」逻辑都在 server/parse.ts，这里只做文件 IO 与路由。
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { buildDetail, buildPiTrajectory, parseSessionText, summarize } from './parse'
import { readSessionPreview } from './preview'
import {
  OPENCODE_DB,
  getOpencodeSessionPreview,
  getOpencodeTrajectory,
  listOpencodeSessions,
} from './opencode'
import { summarizeOpencodeStorage } from './opencode-storage'
import { archivePiSessions, summarizeStorage } from './storage'
import type { ProjectGroup, SessionSummary } from '../shared/types'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT ?? 8787)

/** 数据根目录，可用环境变量覆盖（便于测试或迁移机器） */
const SESSIONS_DIR = process.env.PI_SESSIONS_DIR ?? path.join(os.homedir(), '.pi', 'agent', 'sessions')
/** 归档目录：默认放在 sessions 之外，pi 不会自动读取 */
const ARCHIVE_DIR =
  process.env.PI_ARCHIVE_DIR ?? path.join(os.homedir(), '.pi', 'agent', 'archive', 'sessions')

const app = express()
app.use(express.json({ limit: '1mb' }))

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/** 列出目录下的子目录名 / 文件名；目录不存在时返回空数组 */
async function listEntries(dir: string, kind: 'file' | 'directory'): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((e) => (kind === 'file' ? e.isFile() : e.isDirectory()))
      .map((e) => e.name)
  } catch {
    return []
  }
}

/**
 * 把前端传来的文件路径约束在 sessions 目录内，
 * 防止通过 ../ 之类的手法读取任意系统文件（路径穿越防护）。
 */
function resolveWithinSessions(file: string): string | null {
  const resolved = path.resolve(file)
  const root = path.resolve(SESSIONS_DIR)
  if (resolved === root || !resolved.startsWith(root + path.sep)) return null
  if (!resolved.endsWith('.jsonl')) return null
  return resolved
}

/** 汇总一个会话文件（解析失败则跳过，不拖垮整个列表） */
async function summarizeFile(file: string): Promise<SessionSummary | null> {
  try {
    const text = await fs.readFile(file, 'utf8')
    const { header, entries } = parseSessionText(text)
    if (!header) return null
    return summarize(header, entries, file)
  } catch {
    return null
  }
}

/** 列出所有会话，按项目工作目录分组，组内新会话在前 */
async function listSessions(): Promise<ProjectGroup[]> {
  const projectDirs = await listEntries(SESSIONS_DIR, 'directory')
  const groups: ProjectGroup[] = []

  for (const dir of projectDirs) {
    const dirPath = path.join(SESSIONS_DIR, dir)
    const files = (await listEntries(dirPath, 'file')).filter((f) => f.endsWith('.jsonl'))

    const sessions: SessionSummary[] = []
    let cwd = dir // 兜底：用目录名
    for (const f of files) {
      const summary = await summarizeFile(path.join(dirPath, f))
      if (!summary) continue
      sessions.push(summary)
    }

    // 项目路径以 session 头里的 cwd 为准（目录名是经过转义的，不保证可逆）
    if (sessions.length === 0) continue

    // 直接读第一个会话头里的 cwd（比解码目录名可靠）
    try {
      const text = await fs.readFile(sessions[0].file, 'utf8')
      const { header } = parseSessionText(text)
      if (header?.cwd) cwd = header.cwd
    } catch {
      /* 忽略，用目录名兜底 */
    }

    // 新会话在前
    sessions.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
    groups.push({ cwd, sessions })
  }

  // 项目分组按组内最新会话时间倒序
  groups.sort((a, b) => newest(b) - newest(a))
  return groups
}

/** 组内最新会话的起始时间戳 */
function newest(g: ProjectGroup): number {
  const t = g.sessions[0]?.startedAt
  return t ? new Date(t).getTime() : 0
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

// 列表：所有项目 + 会话摘要
app.get('/api/sessions', async (_req, res) => {
  try {
    res.json(await listSessions())
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 详情：单个会话的完整轨迹
app.get('/api/session', async (req, res) => {
  const file = String(req.query.file ?? '')
  const resolved = resolveWithinSessions(file)
  if (!resolved) {
    res.status(400).json({ error: '非法或越界的会话路径' })
    return
  }
  try {
    const text = await fs.readFile(resolved, 'utf8')
    const { header, entries } = parseSessionText(text)
    if (!header) {
      res.status(400).json({ error: '不是有效的 session 文件' })
      return
    }
    res.json(buildDetail(header, entries))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 存储面板的轻量预览：只读会话开头，用于归档前确认内容
app.get('/api/session/preview', async (req, res) => {
  const file = String(req.query.file ?? '')
  const resolved = resolveWithinSessions(file)
  if (!resolved) {
    res.status(400).json({ error: '非法或越界的会话路径' })
    return
  }
  const rawLimit = Number(req.query.limit ?? 12)
  const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.trunc(rawLimit))) : 12
  try {
    const preview = await readSessionPreview(resolved, limit)
    if (!preview.header) {
      res.status(400).json({ error: '不是有效的 session 文件' })
      return
    }
    res.json(preview)
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 轨迹视图：pi 会话 → Trajectory（与 opencode 共用前端页面）
app.get('/api/session/trajectory', async (req, res) => {
  const file = String(req.query.file ?? '')
  const resolved = resolveWithinSessions(file)
  if (!resolved) {
    res.status(400).json({ error: '非法或越界的会话路径' })
    return
  }
  try {
    const text = await fs.readFile(resolved, 'utf8')
    const { header, entries } = parseSessionText(text)
    if (!header) {
      res.status(400).json({ error: '不是有效的 session 文件' })
      return
    }
    res.json(buildPiTrajectory(header, entries))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// pi subagent lookup by session ID. Resolve only files under the configured sessions root.
app.get('/api/session/trajectory-by-id', async (req, res) => {
  const id = String(req.query.id ?? '')
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: '非法的会话 id' })
    return
  }
  try {
    const projectDirs = await listEntries(SESSIONS_DIR, 'directory')
    for (const dir of projectDirs) {
      const dirPath = path.join(SESSIONS_DIR, dir)
      const files = (await listEntries(dirPath, 'file')).filter((f) => f.endsWith('.jsonl'))
      for (const name of files) {
        const file = path.join(dirPath, name)
        try {
          const text = await fs.readFile(file, 'utf8')
          const { header, entries } = parseSessionText(text)
          if (header?.id !== id) continue
          res.json(buildPiTrajectory(header, entries))
          return
        } catch {
          // Ignore unreadable/malformed files and continue searching.
        }
      }
    }
    res.status(404).json({ error: '未找到该 pi 子会话' })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 存储面板：pi 会话文件大小 / 活跃时间 / Top 文件 / 归档区
app.get('/api/storage', async (_req, res) => {
  try {
    res.json(
      await summarizeStorage({
        sessionsDir: SESSIONS_DIR,
        archiveDir: ARCHIVE_DIR,
        opencodeDb: OPENCODE_DB,
      }),
    )
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 存储面板：opencode 只读统计（按项目 / 会话估算内容大小 + 数据库与附属目录）
app.get('/api/storage/opencode', async (_req, res) => {
  try {
    res.json(await summarizeOpencodeStorage(OPENCODE_DB))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// 归档：把选中的 pi 会话移动到归档目录（不删除）
app.post('/api/storage/archive', async (req, res) => {
  const body = req.body as { files?: unknown } | undefined
  const files = Array.isArray(body?.files)
    ? body.files.filter((f): f is string => typeof f === 'string')
    : []
  if (files.length === 0) {
    res.status(400).json({ error: 'files 必须是非空字符串数组' })
    return
  }
  try {
    res.json(await archivePiSessions(files, SESSIONS_DIR, ARCHIVE_DIR))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// opencode 列表：按项目分组（复用同一 ProjectGroup 契约，file 字段存会话 id）
app.get('/api/opencode/sessions', async (_req, res) => {
  try {
    res.json(await listOpencodeSessions())
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// opencode 会话预览：只读开头若干条消息 / 片段（存储面板使用）
app.get('/api/opencode/session/preview', async (req, res) => {
  const id = String(req.query.id ?? '')
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: '非法的会话 id' })
    return
  }
  const rawLimit = Number(req.query.limit ?? 12)
  const limit = Number.isFinite(rawLimit) ? Math.min(30, Math.max(1, Math.trunc(rawLimit))) : 12
  try {
    const preview = await getOpencodeSessionPreview(id, limit)
    if (!preview) {
      res.status(404).json({ error: '未找到该 opencode 会话' })
      return
    }
    res.json(preview)
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// opencode 详情：单个会话 → Trajectory 记录
app.get('/api/opencode/session', async (req, res) => {
  const id = String(req.query.id ?? '')
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: '非法的会话 id' })
    return
  }
  try {
    const detail = await getOpencodeTrajectory(id)
    if (!detail) {
      res.status(404).json({ error: '未找到该 opencode 会话' })
      return
    }
    res.json(detail)
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// ---------------------------------------------------------------------------
// 生产：托管前端构建产物 + SPA 回退
// ---------------------------------------------------------------------------
if (process.env.NODE_ENV === 'production') {
  const dist = path.join(__dirname, '..', 'dist')
  app.use(express.static(dist))
  // 非 /api 的 GET 都回退到 index.html（支持前端路由）
  app.get(/^\/(?!api).*/, (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'))
  })
}

const server = app.listen(PORT, () => {
  console.log(`[agent-trace] API 已就绪：http://localhost:${PORT}`)
  console.log(`[agent-trace] 数据目录：${SESSIONS_DIR}`)
  console.log(`[agent-trace] opencode 数据库：${OPENCODE_DB}`)
  console.log(`[agent-trace] 归档目录：${ARCHIVE_DIR}`)
})

// 端口被占用时给出友好提示，而不是抛裸堆栈
// （常见原因：上一次的进程没退出，或另开了个实例）
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[agent-trace] 端口 ${PORT} 已被占用，可能是上次的进程没退出。`)
    console.error(`[agent-trace] 释放端口：lsof -ti :${PORT} | xargs kill -9`)
    console.error(`[agent-trace] 或换端口重启：PORT=8790 npm run dev`)
    process.exit(1)
  }
  throw err
})

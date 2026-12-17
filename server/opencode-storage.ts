/**
 * opencode 存储统计（只读）。
 *
 * opencode 把所有会话放在单个 SQLite 数据库里：
 * - 每个会话的「内容大小」按 session_message + session_part 的 JSON 字节估算，
 *   不等同于 SQLite 文件页的真实占用（页开销、索引、WAL 另计）；
 * - snapshot / log / shell / tool-output 是数据目录下的附属目录，单独统计；
 * - 全程只读打开数据库，不写库、不建表。
 */
import { existsSync, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  OpencodeStorageProject,
  OpencodeStorageSession,
  OpencodeStorageSummary,
} from '../shared/types'
import { OPENCODE_DB } from './opencode'

interface StorageRow {
  id: string
  title: string | null
  directory: string | null
  parent_id: string | null
  time_created: number
  time_updated: number
  time_archived: number | null
  size_bytes: number | null
  message_count: number | null
  part_count: number | null
}

async function fileBytes(file: string): Promise<number> {
  try {
    return (await fs.stat(file)).size
  } catch {
    return 0
  }
}

async function collectFiles(dir: string, out: string[]): Promise<void> {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await collectFiles(full, out)
    else if (entry.isFile()) out.push(full)
  }
}

/** 递归统计目录字节；文件 stat 用固定并发池，避免大 snapshot 目录打满 fd */
async function directoryBytes(dir: string): Promise<number> {
  const files: string[] = []
  await collectFiles(dir, files)
  if (files.length === 0) return 0
  let next = 0
  const workers = Array.from({ length: Math.min(32, files.length) }, async () => {
    let subtotal = 0
    for (;;) {
      const i = next++
      if (i >= files.length) return subtotal
      subtotal += await fileBytes(files[i])
    }
  })
  const totals = await Promise.all(workers)
  return totals.reduce((sum, n) => sum + n, 0)
}

function iso(ms: number): string {
  const d = new Date(Number.isFinite(ms) ? ms : 0)
  return d.toISOString()
}

/** 首页目录替换成 ~，避免在界面和截图里出现完整用户名路径 */
function displayPath(file: string): string {
  const home = homedir()
  if (file === home) return '~'
  if (file.startsWith(home + path.sep)) return `~${file.slice(home.length)}`
  return file
}

/** 汇总 opencode 存储；数据库不存在时返回全 0 的空快照 */
export async function summarizeOpencodeStorage(
  dbPath = OPENCODE_DB,
): Promise<OpencodeStorageSummary> {
  const resolved = path.resolve(dbPath)
  const dataDir = path.dirname(resolved)
  const [dbBytes, walBytes, snapshotBytes, toolOutputBytes, logBytes, shellBytes] =
    await Promise.all([
      fileBytes(resolved),
      fileBytes(`${resolved}-wal`),
      directoryBytes(path.join(dataDir, 'snapshot')),
      directoryBytes(path.join(dataDir, 'tool-output')),
      directoryBytes(path.join(dataDir, 'log')),
      directoryBytes(path.join(dataDir, 'shell')),
    ])

  const empty: OpencodeStorageSummary = {
    dbPath: displayPath(resolved),
    dbBytes,
    walBytes,
    snapshotBytes,
    toolOutputBytes,
    logBytes,
    shellBytes,
    sessionCount: 0,
    messageCount: 0,
    partCount: 0,
    contentBytes: 0,
    projects: [],
    topSessions: [],
  }
  if (!existsSync(resolved)) return empty

  const db = new DatabaseSync(resolved, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 3000')
  let rows: StorageRow[]
  try {
    rows = db
      .prepare(
        `SELECT s.id, s.title, s.directory, s.parent_id,
                s.time_created, s.time_updated, s.time_archived,
                COALESCE(m.bytes, 0) + COALESCE(p.bytes, 0) AS size_bytes,
                COALESCE(m.cnt, 0) AS message_count,
                COALESCE(p.cnt, 0) AS part_count
           FROM session_v2 s
           LEFT JOIN (
             SELECT session_id,
                    SUM(length(CAST(data AS BLOB))) AS bytes,
                    SUM(CASE WHEN type IN ('user', 'assistant') THEN 1 ELSE 0 END) AS cnt
               FROM session_message GROUP BY session_id
           ) m ON m.session_id = s.id
           LEFT JOIN (
             SELECT session_id,
                    SUM(length(CAST(data AS BLOB))) AS bytes,
                    COUNT(*) AS cnt
               FROM session_part GROUP BY session_id
           ) p ON p.session_id = s.id`,
      )
      .all() as unknown as StorageRow[]
  } finally {
    db.close()
  }

  const sessions: OpencodeStorageSession[] = rows.map((row) => ({
    id: row.id,
    title: (row.title ?? '').trim() || '(无标题)',
    directory: row.directory || '(未知目录)',
    ...(row.parent_id ? { parentId: row.parent_id, nested: true } : {}),
    sizeBytes: Number(row.size_bytes) || 0,
    messageCount: Number(row.message_count) || 0,
    partCount: Number(row.part_count) || 0,
    startedAt: iso(Number(row.time_created)),
    updatedAt: iso(Number(row.time_updated)),
    ...(row.time_archived ? { archived: true } : {}),
  }))

  const byDir = new Map<string, OpencodeStorageSession[]>()
  for (const session of sessions) {
    const list = byDir.get(session.directory) ?? []
    list.push(session)
    byDir.set(session.directory, list)
  }

  const projects: OpencodeStorageProject[] = [...byDir.entries()]
    .map(([directory, list]) => ({
      directory,
      sizeBytes: list.reduce((sum, s) => sum + s.sizeBytes, 0),
      sessions: list.sort(
        (a, b) => b.sizeBytes - a.sizeBytes || b.updatedAt.localeCompare(a.updatedAt),
      ),
    }))
    .sort(
      (a, b) => b.sizeBytes - a.sizeBytes || b.directory.localeCompare(a.directory),
    )

  return {
    ...empty,
    sessionCount: sessions.length,
    messageCount: sessions.reduce((sum, s) => sum + s.messageCount, 0),
    partCount: sessions.reduce((sum, s) => sum + s.partCount, 0),
    contentBytes: sessions.reduce((sum, s) => sum + s.sizeBytes, 0),
    projects,
    topSessions: [...sessions]
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, 10),
  }
}

/**
 * 存储面板的数据源：扫描 pi 会话目录的文件大小 / 活跃时间 / Top 文件，
 * 并把选中的旧会话移动到归档目录（不删除）。
 *
 * 归档只处理 sessions 目录内的 .jsonl；最近活跃（默认 10 分钟）的文件会被跳过。
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  ArchiveResult,
  StorageFile,
  StorageProject,
  StorageSummary,
} from '../shared/types'

/** 只读文件头，足够拿到 session header + 首条用户消息 */
const HEAD_BYTES = 48 * 1024
/** 归档保护窗口：最近活跃的会话不移动 */
const YOUNG_MS = 10 * 60 * 1000
/** 单次归档最多处理多少个文件（避免误操作/请求过大） */
const MAX_ARCHIVE_BATCH = 1000

interface SessionMeta {
  name: string
  project: string
  startedAt?: string
  id?: string
}

function firstLine(text: string, max = 64): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? line.slice(0, max) + '…' : line
}

/** 读取文件头；读取失败时返回空串 */
async function readHead(file: string): Promise<string> {
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null
  try {
    handle = await fs.open(file, 'r')
    const buffer = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } catch {
    return ''
  } finally {
    await handle?.close().catch(() => {})
  }
}

/** 从目录名兜底解出 cwd（pi 会把 / 转义成 -） */
function projectFromDirName(dirName: string): string {
  const trimmed = dirName.replace(/^--/, '').replace(/--$/, '')
  const guess = '/' + trimmed.replace(/-/g, '/')
  return guess.replace(/\/+/g, '/')
}

/** 轻量读取 session header / 首条用户消息，用于展示名与项目 */
async function readMeta(file: string, projectDir: string): Promise<SessionMeta> {
  const head = await readHead(file)
  let name = ''
  let project = ''
  let startedAt: string | undefined
  let id: string | undefined
  for (const line of head.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
    if (obj.type === 'session') {
      if (typeof obj.cwd === 'string') project = obj.cwd
      if (typeof obj.timestamp === 'string') startedAt = obj.timestamp
      if (typeof obj.id === 'string') id = obj.id
      continue
    }
    if (obj.type === 'message') {
      const message = obj.message as Record<string, unknown> | undefined
      if (message?.role !== 'user') continue
      const content = message.content
      if (typeof content === 'string') name = firstLine(content)
      else if (Array.isArray(content)) {
        name = firstLine(
          content
            .filter((b): b is { type: string; text: string } => {
              return !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'text' &&
                typeof (b as { text?: unknown }).text === 'string'
            })
            .map((b) => b.text)
            .join(' '),
        )
      }
      if (name) break
    }
  }
  if (!project) project = projectFromDirName(projectDir)
  if (!name) {
    const stamp = startedAt ? startedAt.slice(0, 16).replace('T', ' ') : ''
    name = stamp || path.basename(file, '.jsonl').slice(0, 12)
    if (id) name += ` · ${id.slice(0, 8)}`
  }
  return { name, project, startedAt, id }
}

/** 递归收集目录下所有 .jsonl 文件 */
async function findJsonlFiles(root: string): Promise<Array<{ file: string; relative: string }>> {
  const out: Array<{ file: string; relative: string }> = []
  async function walk(dir: string) {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) await walk(full)
        else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          out.push({ file: full, relative: path.relative(root, full) })
        }
      }
    } catch {
      /* 目录不存在或不可读：跳过 */
    }
  }
  await walk(root)
  return out
}

/** 归档目录的累计大小 / 文件数（不存在时为 0） */
async function archiveStats(archiveDir: string): Promise<{ bytes: number; count: number }> {
  const files = await findJsonlFiles(archiveDir)
  let bytes = 0
  for (const { file } of files) {
    try {
      bytes += (await fs.stat(file)).size
    } catch {
      /* 忽略瞬时消失的文件 */
    }
  }
  return { bytes, count: files.length }
}

export interface StorageInput {
  sessionsDir: string
  archiveDir: string
  opencodeDb?: string
}

/**
 * 扫描 pi 会话与归档目录，产出存储面板快照。
 * 单个文件读取失败不会影响其他文件。
 */
export async function summarizeStorage(input: StorageInput): Promise<StorageSummary> {
  const root = path.resolve(input.sessionsDir)
  const entries = await findJsonlFiles(root)
  const files: StorageFile[] = []

  for (const { file, relative } of entries) {
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(file)
    } catch {
      continue
    }
    const projectDir = relative.split(path.sep)[0] ?? ''
    const meta = await readMeta(file, projectDir)
    const nested = relative.split(path.sep).length > 2
    files.push({
      file,
      name: (nested ? '↳ ' : '') + meta.name,
      project: meta.project,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      startedAt: meta.startedAt,
      nested: nested || undefined,
    })
  }

  const byProject = new Map<string, StorageProject>()
  for (const file of files) {
    const group = byProject.get(file.project) ?? {
      cwd: file.project,
      sizeBytes: 0,
      files: [],
    }
    group.sizeBytes += file.sizeBytes
    group.files.push(file)
    byProject.set(file.project, group)
  }
  const projects = [...byProject.values()]
    .map((group) => ({
      ...group,
      files: group.files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)),
    }))
    .sort((a, b) => b.sizeBytes - a.sizeBytes)

  const archive = await archiveStats(input.archiveDir)
  let opencodeDbBytes: number | undefined
  if (input.opencodeDb) {
    try {
      opencodeDbBytes = (await fs.stat(input.opencodeDb)).size
    } catch {
      opencodeDbBytes = undefined
    }
  }

  return {
    totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0),
    fileCount: files.length,
    archiveBytes: archive.bytes,
    archiveFileCount: archive.count,
    archiveDir: path.resolve(input.archiveDir),
    projects,
    topFiles: [...files].sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 15),
    opencodeDbBytes,
  }
}

/** 把文件移动到归档目录，保留相对目录结构；不覆盖已有文件 */
async function moveToArchive(file: string, root: string, archiveRoot: string): Promise<number> {
  const stat = await fs.stat(file)
  if (Date.now() - stat.mtimeMs < YOUNG_MS) {
    throw new Error('最近 10 分钟仍活跃，已跳过')
  }
  const relative = path.relative(root, file)
  let dest = path.join(archiveRoot, relative)
  await fs.mkdir(path.dirname(dest), { recursive: true })
  try {
    await fs.access(dest)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    dest = dest.replace(/\.jsonl$/, `.archived-${stamp}.jsonl`)
  } catch {
    /* 目标不存在，直接移动 */
  }
  try {
    await fs.rename(file, dest)
  } catch (err) {
    // 跨卷时退化为复制 + 删除
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      await fs.copyFile(file, dest)
      await fs.unlink(file)
    } else {
      throw err
    }
  }
  try {
    await fs.appendFile(
      path.join(archiveRoot, 'archive-manifest.jsonl'),
      JSON.stringify({
        time: new Date().toISOString(),
        file: relative,
        sizeBytes: stat.size,
      }) + '\n',
    )
  } catch {
    /* manifest 是审计附加项，失败不影响归档 */
  }
  // 清理空的项目目录（不递归删除，不会误删其他会话）
  let dir = path.dirname(file)
  while (dir.startsWith(root + path.sep) && dir !== root) {
    try {
      await fs.rmdir(dir)
    } catch {
      break
    }
    dir = path.dirname(dir)
  }
  return stat.size
}

/**
 * 把给定的 pi 会话文件移动到归档目录。
 * 只接受 sessions 根目录内的 .jsonl；越界/不存在/仍活跃的文件会进入 errors。
 */
export async function archivePiSessions(
  files: readonly string[],
  sessionsDir: string,
  archiveDir: string,
): Promise<ArchiveResult> {
  const root = path.resolve(sessionsDir)
  const archiveRoot = path.resolve(archiveDir)
  const unique = [...new Set(files)].slice(0, MAX_ARCHIVE_BATCH)
  let archived = 0
  let bytes = 0
  const errors: string[] = []

  for (const input of unique) {
    const resolved = path.resolve(input)
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      errors.push(`${input}: 不在 sessions 目录内`)
      continue
    }
    if (!resolved.endsWith('.jsonl')) {
      errors.push(`${input}: 不是会话文件`)
      continue
    }
    try {
      bytes += await moveToArchive(resolved, root, archiveRoot)
      archived += 1
    } catch (err) {
      errors.push(`${path.basename(resolved)}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return { archived, bytes, archiveDir: archiveRoot, errors }
}
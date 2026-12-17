/**
 * 前端 API 客户端 —— 与后端（server/index.ts）的契约封装。
 * 开发时经 Vite 代理、生产时同源，因此这里都使用相对路径 /api/*。
 */
import type {
  ArchiveResult,
  OpencodeStorageSummary,
  ProjectGroup,
  SessionDetail,
  SessionPreview,
  StorageSummary,
  TrajectoryView,
} from './types'

/** 拉取所有项目及其会话摘要列表（pi 数据源） */
export async function fetchSessions(): Promise<ProjectGroup[]> {
  const res = await fetch('/api/sessions')
  if (!res.ok) throw new Error(`加载会话列表失败（${res.status}）`)
  return res.json()
}

/** 拉取单个会话的完整轨迹详情（pi 数据源） */
export async function fetchSessionDetail(file: string): Promise<SessionDetail> {
  const res = await fetch(`/api/session?file=${encodeURIComponent(file)}`)
  if (!res.ok) throw new Error(`加载会话详情失败（${res.status}）`)
  return res.json()
}

/** opencode 会话的轻量预览（存储面板使用，只读开头若干条） */
export async function fetchOpencodeSessionPreview(
  id: string,
  limit = 12,
): Promise<SessionPreview> {
  const res = await fetch(
    `/api/opencode/session/preview?id=${encodeURIComponent(id)}&limit=${limit}`,
  )
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ?? ''
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(detail || `加载 opencode 会话预览失败（${res.status}）`)
  }
  return res.json()
}

/** 拉取单个会话的轻量预览（存储面板归档前确认内容） */
export async function fetchSessionPreview(file: string, limit = 12): Promise<SessionPreview> {
  const res = await fetch(`/api/session/preview?file=${encodeURIComponent(file)}&limit=${limit}`)
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ?? ''
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(detail || `加载会话预览失败（${res.status}）`)
  }
  return res.json()
}

/** 拉取 opencode 会话列表（按项目分组，file 字段存 opencode 会话 id） */
export async function fetchOpencodeSessions(): Promise<ProjectGroup[]> {
  const res = await fetch('/api/opencode/sessions')
  if (!res.ok) throw new Error(`加载 opencode 会话列表失败（${res.status}）`)
  return res.json()
}

/** 拉取 pi 会话的 Trajectory（与 opencode 共用同一视图契约） */
export async function fetchPiTrajectory(file: string): Promise<TrajectoryView> {
  const res = await fetch(`/api/session/trajectory?file=${encodeURIComponent(file)}`)
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ?? ''
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(detail || `加载 pi 轨迹失败（${res.status}）`)
  }
  return res.json()
}

/** Open a pi child session by the session ID recorded in its parent tool details. */
export async function fetchPiTrajectoryById(id: string): Promise<TrajectoryView> {
  const res = await fetch(`/api/session/trajectory-by-id?id=${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error(`加载 pi 子会话失败（${res.status}）`)
  return res.json()
}

/** 拉取单个 opencode 会话的 Trajectory */
export async function fetchOpencodeTrajectory(id: string): Promise<TrajectoryView> {
  const res = await fetch(`/api/opencode/session?id=${encodeURIComponent(id)}`)
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ?? ''
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(detail || `加载 opencode 轨迹失败（${res.status}）`)
  }
  return res.json()
}


/** 存储面板：pi 会话文件大小、活跃时间、归档区、Top 大文件 */
export async function fetchStorage(): Promise<StorageSummary> {
  const res = await fetch('/api/storage')
  if (!res.ok) throw new Error(`加载存储信息失败（${res.status}）`)
  return res.json()
}

/** 存储面板：opencode 只读存储统计（按项目 / 会话 + 数据库 / 附属目录） */
export async function fetchOpencodeStorage(): Promise<OpencodeStorageSummary> {
  const res = await fetch('/api/storage/opencode')
  if (!res.ok) throw new Error(`加载 opencode 存储信息失败（${res.status}）`)
  return res.json()
}

/** 把选中的 pi 会话移动到归档目录（不删除） */
export async function archiveSessions(files: string[]): Promise<ArchiveResult> {
  const res = await fetch('/api/storage/archive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files }),
  })
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ?? ''
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(detail || `归档失败（${res.status}）`)
  }
  return res.json()
}

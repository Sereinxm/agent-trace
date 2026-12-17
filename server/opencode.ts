/**
 * opencode 数据源 —— 只读查询 ~/.local/share/opencode/opencode.db，
 * 把 session / message / part 映射成 AgentTrace 的会话摘要与 Trajectory 记录。
 *
 * 只读打开（WAL 下也安全）：不写库、不建表；opencode 服务在跑时也能读。
 * 映射模型对齐 DeepSeek Harness 的 Trajectory：轮次 + 记录 + 计时 + 用量 + 输入输出。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  ProjectGroup,
  SessionPreview,
  SessionPreviewItem,
  SessionPreviewRole,
  SessionSummary,
  TrajectoryRecord,
  TrajectoryUsage,
  TrajectoryView,
} from '../shared/types'
import { clipPreviewText } from './preview'

/** opencode 数据库路径，可用环境变量覆盖（便于测试或迁移机器） */
export const OPENCODE_DB =
  process.env.OPENCODE_DB ?? path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db')

// ---------------------------------------------------------------------------
// 内部行类型 / 数据库结构
// ---------------------------------------------------------------------------

interface SessionRow {
  id: string
  parent_id: string | null
  title: string | null
  directory: string | null
  agent: string | null
  model: string | null
  cost: number
  tokens_input: number
  tokens_output: number
  tokens_reasoning: number
  tokens_cache_read: number
  tokens_cache_write: number
  time_created: number
  time_updated: number
}

interface SessionListRow extends SessionRow {
  message_count: number
  tool_calls: number
}

interface MessageRow {
  id: string
  type: string
  seq: number
  time_created: number
  time_updated: number
  data: string
}

interface PartRow {
  message_id: string
  ordinal: number
  type: string
  time_created: number
  time_updated: number
  data: string
}

interface ChildSessionRow {
  id: string
  title: string | null
  directory: string
  agent: string | null
  model: string | null
  time_created: number
}

/** message.data 的宽松形状（只取用到的字段） */
interface MessageData {
  time?: { created?: number; firstToken?: number; streamed?: number; completed?: number }
  text?: string
  agent?: string
  model?: { id?: string; providerID?: string; variant?: string }
  finish?: string
  cost?: number
  tokens?: {
    input?: number
    output?: number
    reasoning?: number
    cache?: { read?: number; write?: number }
  }
  summary?: string
}

/** part.data 的宽松形状 */
interface PartData {
  type?: string
  text?: string
  id?: string
  name?: string
  state?: {
    status?: string
    input?: unknown
    content?: unknown
    metadata?: unknown
  }
  time?: { created?: number; ran?: number; completed?: number }
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

/** 取单行摘要：压平换行、截断 */
function firstLine(text: string | undefined | null, max = 140): string {
  if (!text) return ''
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? line.slice(0, max) + '…' : line
}

/** 把 tool state.content（[{type:'text',text}] / string / 其他）拼成文本 */
function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const item of content) {
      if (typeof item === 'string') parts.push(item)
      else if (item && typeof item === 'object') {
        const text = (item as { text?: unknown }).text
        if (typeof text === 'string') parts.push(text)
      }
    }
    return parts.filter((s) => s.length > 0).join('\n')
  }
  if (content == null) return ''
  try {
    return JSON.stringify(content, null, 2)
  } catch {
    return String(content)
  }
}

/** 从 model JSON 里取模型 id 列表（容错） */
function parseModelIds(raw: string | null): string[] {
  if (!raw) return []
  const parsed = parseJson<{ id?: unknown }>(raw)
  if (parsed && typeof parsed.id === 'string' && parsed.id) return [parsed.id]
  return []
}

/** 工具调用的行摘要：优先显示关键参数（命令 / 路径 / 查询） */
function toolSummary(name: string, input: unknown): string {
  if (input && typeof input === 'object') {
    const rec = input as Record<string, unknown>
    const keys = ['command', 'filePath', 'path', 'pattern', 'query', 'url', 'projectPath', 'description']
    for (const key of keys) {
      const value = rec[key]
      if (typeof value === 'string' && value.trim()) return `${name} · ${firstLine(value, 120)}`
    }
  }
  const raw = input == null ? '' : JSON.stringify(input)
  return raw && raw !== '{}' ? `${name} · ${firstLine(raw, 100)}` : name
}

/** 从 JSON 文本里安全取值 */
function partTime(pd: PartData | null, fallbackCreated: number, fallbackUpdated: number): {
  startedAt: number | null
  endedAt: number | null
  durationMs: number | null
} {
  const startedAt = pd?.time?.created ?? fallbackCreated ?? null
  const endedAt = pd?.time?.completed ?? fallbackUpdated ?? null
  const durationMs =
    startedAt != null && endedAt != null ? Math.max(0, endedAt - startedAt) : null
  return { startedAt, endedAt, durationMs }
}

// ---------------------------------------------------------------------------
// 列表：按项目（directory）分组
// ---------------------------------------------------------------------------

/**
 * 列出 opencode 的所有会话，按项目工作目录分组。
 * 数据库不存在时返回空数组（不抛错，前端显示「没有会话」）。
 */
export async function listOpencodeSessions(dbPath = OPENCODE_DB): Promise<ProjectGroup[]> {
  if (!fs.existsSync(dbPath)) return []
  const db = new DatabaseSync(dbPath, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 3000')
  try {
    const rows = db
      .prepare(
        `SELECT s.id, s.title, s.directory, s.agent, s.model, s.cost,
                s.tokens_input, s.tokens_output, s.tokens_reasoning,
                s.tokens_cache_read, s.tokens_cache_write,
                s.time_created, s.time_updated,
                (SELECT COUNT(*) FROM session_message m
                  WHERE m.session_id = s.id AND m.type IN ('user', 'assistant')) AS message_count,
                (SELECT COUNT(*) FROM session_part p
                  WHERE p.session_id = s.id AND p.type = 'tool') AS tool_calls
           FROM session_v2 s
          ORDER BY s.time_created DESC`,
      )
      .all() as unknown as SessionListRow[]

    const byDir = new Map<string, SessionSummary[]>()
    for (const r of rows) {
      const cwd = r.directory || '(未知目录)'
      const summary: SessionSummary = {
        // 复用 SessionSummary 契约：file 字段在 opencode 源下存会话 id
        file: r.id,
        id: r.id,
        name: (r.title ?? '').trim() || '(无标题)',
        startedAt: new Date(r.time_created).toISOString(),
        messageCount: num(r.message_count),
        toolCalls: num(r.tool_calls),
        totalTokens:
          num(r.tokens_input) +
          num(r.tokens_output) +
          num(r.tokens_reasoning) +
          num(r.tokens_cache_read) +
          num(r.tokens_cache_write),
        totalCost: num(r.cost),
        models: parseModelIds(r.model),
        durationMs: Math.max(0, num(r.time_updated) - num(r.time_created)),
      }
      const list = byDir.get(cwd) ?? []
      list.push(summary)
      byDir.set(cwd, list)
    }

    const groups: ProjectGroup[] = []
    for (const [cwd, sessions] of byDir) {
      sessions.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
      groups.push({ cwd, sessions })
    }
    groups.sort((a, b) => {
      const ta = a.sessions[0] ? new Date(a.sessions[0].startedAt).getTime() : 0
      const tb = b.sessions[0] ? new Date(b.sessions[0].startedAt).getTime() : 0
      return tb - ta
    })
    return groups
  } finally {
    db.close()
  }
}

// ---------------------------------------------------------------------------
// 详情：单个会话 → Trajectory
// ---------------------------------------------------------------------------

/**
 * 读取单个 opencode 会话并映射为 Trajectory。
 * 会话不存在时返回 null。
 */
export async function getOpencodeTrajectory(
  id: string,
  dbPath = OPENCODE_DB,
): Promise<TrajectoryView | null> {
  if (!fs.existsSync(dbPath)) return null
  const db = new DatabaseSync(dbPath, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 3000')
  try {
    const session = db
      .prepare(
        `SELECT id, parent_id, title, directory, agent, model, cost,
                tokens_input, tokens_output, tokens_reasoning,
                tokens_cache_read, tokens_cache_write,
                time_created, time_updated
           FROM session_v2 WHERE id = ?`,
      )
      .get(id) as unknown as SessionRow | undefined
    if (!session) return null

    const childSessions = db
      .prepare(`SELECT id, title, directory, agent, model, time_created
                  FROM session_v2 WHERE parent_id = ? ORDER BY time_created ASC`)
      .all(id) as unknown as ChildSessionRow[]

    const messages = db
      .prepare(
        `SELECT id, type, seq, time_created, time_updated, data
           FROM session_message WHERE session_id = ? ORDER BY seq ASC`,
      )
      .all(id) as unknown as MessageRow[]
    const parts = db
      .prepare(
        `SELECT message_id, ordinal, type, time_created, time_updated, data
           FROM session_part WHERE session_id = ? ORDER BY message_id, ordinal ASC`,
      )
      .all(id) as unknown as PartRow[]

    const partsByMessage = new Map<string, PartRow[]>()
    for (const p of parts) {
      const list = partsByMessage.get(p.message_id) ?? []
      list.push(p)
      partsByMessage.set(p.message_id, list)
    }

    const records: TrajectoryRecord[] = []
    const push = (rec: Omit<TrajectoryRecord, 'index'>) => {
      records.push({ ...rec, index: records.length + 1 })
    }

    let turn = 0
    let step = 0
    let firstUserText = ''
    let firstStartedAt: number | null = null
    let lastEndedAt: number | null = null
    const touchSpan = (start: number | null, end: number | null) => {
      if (start != null) firstStartedAt = firstStartedAt == null ? start : Math.min(firstStartedAt, start)
      if (end != null) lastEndedAt = lastEndedAt == null ? end : Math.max(lastEndedAt, end)
    }

    for (const row of messages) {
      const data = parseJson<MessageData>(row.data) ?? {}
      const created = data.time?.created ?? row.time_created

      if (row.type === 'assistant') {
        step += 1
        const start = data.time?.created ?? row.time_created
        const end = data.time?.completed ?? null
        const durationMs = end != null ? Math.max(0, end - start) : null
        const ttftMs =
          data.time?.firstToken != null ? Math.max(0, data.time.firstToken - start) : null
        const decodeMs =
          data.time?.completed != null && data.time?.firstToken != null
            ? Math.max(0, data.time.completed - data.time.firstToken)
            : null

        const tokens = data.tokens
        const usage: TrajectoryUsage = {
          input: num(tokens?.input),
          output: num(tokens?.output),
          reasoning: num(tokens?.reasoning),
          cacheRead: num(tokens?.cache?.read),
          cacheWrite: num(tokens?.cache?.write),
          cost: num(data.cost),
        }

        const msgParts = partsByMessage.get(row.id) ?? []
        const childRecords: Array<Omit<TrajectoryRecord, 'index'>> = []
        const texts: string[] = []
        const thinkings: string[] = []

        for (const part of msgParts) {
          const pd = parseJson<PartData>(part.data)
          const partType = pd?.type ?? part.type
          const recordId = `part:${row.id}:${part.ordinal}`

          if (partType === 'reasoning') {
            const { startedAt, endedAt, durationMs: dur } = partTime(
              pd,
              part.time_created,
              part.time_updated,
            )
            const text = pd?.text ?? ''
            if (text) thinkings.push(text)
            childRecords.push({
              kind: 'reasoning',
              turn,
              step,
              recordId,
              startedAt,
              endedAt,
              durationMs: dur,
              ttftMs: null,
              decodeMs: null,
              preview: firstLine(text, 120) || '（空思考）',
              thinkingDetail: text || undefined,
            })
          } else if (partType === 'text') {
            const text = pd?.text ?? ''
            if (!text.trim()) continue // 纯占位空白文本不产生记录
            texts.push(text)
            childRecords.push({
              kind: 'text',
              turn,
              step,
              recordId,
              startedAt: part.time_created,
              endedAt: part.time_updated,
              durationMs: Math.max(0, part.time_updated - part.time_created),
              ttftMs: null,
              decodeMs: null,
              preview: firstLine(text, 140),
              outputDetail: text,
            })
          } else if (partType === 'tool') {
            const { startedAt, endedAt, durationMs: dur } = partTime(
              pd,
              part.time_created,
              part.time_updated,
            )
            const status = pd?.state?.status ?? 'unknown'
            const input = pd?.state?.input
            const output = textOfContent(pd?.state?.content)
            const name = pd?.name ?? 'tool'
            childRecords.push({
              kind: 'tool',
              turn,
              step,
              recordId,
              startedAt,
              endedAt,
              durationMs: dur,
              ttftMs: null,
              decodeMs: null,
              preview: toolSummary(name, input),
              inputDetail: JSON.stringify(input ?? {}, null, 2),
              outputDetail: output || undefined,
              tool: {
                callId: pd?.id ?? '',
                name,
                status,
                error: status === 'error',
              },
            })
          }
        }

        touchSpan(start, end)
        for (const child of childRecords) touchSpan(child.startedAt, child.endedAt)

        const outputDetail = texts.join('\n\n')
        push({
          kind: 'assistant',
          turn,
          step,
          recordId: `msg:${row.id}`,
          startedAt: start,
          endedAt: end,
          durationMs,
          ttftMs,
          decodeMs,
          agent: data.agent,
          model: data.model?.id,
          provider: data.model?.providerID,
          finish: data.finish,
          usage,
          preview: firstLine(outputDetail, 140) || '（仅工具调用）',
          outputDetail: outputDetail || undefined,
          thinkingDetail: thinkings.join('\n\n') || undefined,
        })
        // 助手行之后按 ordinal 顺序挂上它内部的块（思考 / 文本 / 工具）
        for (const child of childRecords) {
          records.push({ ...child, index: records.length + 1 })
        }
        continue
      }

      if (row.type === 'user') {
        turn += 1
        step = 0
        const text = data.text ?? ''
        if (!firstUserText && text.trim()) firstUserText = firstLine(text, 80)
        touchSpan(created, created)
        push({
          kind: 'user',
          turn,
          step,
          recordId: `msg:${row.id}`,
          startedAt: created,
          endedAt: created,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: firstLine(text, 140) || '（空消息）',
          inputDetail: text,
        })
        continue
      }

      if (row.type === 'system') {
        const text = data.text ?? ''
        touchSpan(created, created)
        push({
          kind: 'system',
          turn,
          step,
          recordId: `msg:${row.id}`,
          startedAt: created,
          endedAt: created,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: firstLine(text, 140) || '（空系统消息）',
          inputDetail: text,
        })
        continue
      }

      if (row.type === 'synthetic') {
        const text = data.text ?? ''
        touchSpan(created, created)
        push({
          kind: 'context',
          turn,
          step,
          recordId: `msg:${row.id}`,
          startedAt: created,
          endedAt: created,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: firstLine(text, 140) || '（空上下文）',
          inputDetail: text,
        })
        continue
      }

      if (row.type === 'compaction') {
        const summary = data.summary ?? ''
        touchSpan(created, created)
        push({
          kind: 'compaction',
          turn,
          step,
          recordId: `msg:${row.id}`,
          startedAt: created,
          endedAt: created,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          model: data.model?.id,
          provider: data.model?.providerID,
          preview: `上下文压缩 · ${firstLine(summary, 120)}`,
          outputDetail: summary || undefined,
        })
        continue
      }

      // idle / agent-switched / model-switched 等不作为记录行
    }

    // 汇总统计
    let input = 0
    let output = 0
    let reasoning = 0
    let cacheRead = 0
    let cacheWrite = 0
    let cost = 0
    let tools = 0
    const modelSet = new Set<string>()
    for (const r of records) {
      if (r.usage) {
        input += r.usage.input
        output += r.usage.output
        reasoning += r.usage.reasoning
        cacheRead += r.usage.cacheRead
        cacheWrite += r.usage.cacheWrite
        cost += r.usage.cost
      }
      if (r.tool) tools += 1
      if (r.model) modelSet.add(r.model)
    }

    // Match one child session to its parent subagent tool call. opencode stores
    // child.parent_id and the matching tool input description independently, so
    // pair by title/description and nearest preceding tool timestamp.
    const subagentCalls = records.filter((record) => record.kind === 'tool'
      && /^(subagent|task)$/i.test(record.tool?.name ?? ''))
    const matchedCalls = new Set<string>()
    for (const child of childSessions) {
      const candidates = subagentCalls.filter((record) => {
        if (matchedCalls.has(record.recordId)) return false
        try {
          const input = JSON.parse(record.inputDetail ?? '{}') as { description?: unknown }
          return typeof input.description === 'string' && input.description === child.title
        } catch {
          return false
        }
      })
      candidates.sort((a, b) => {
        const childTime = child.time_created
        const aDistance = a.startedAt == null || a.startedAt > childTime ? Number.MAX_SAFE_INTEGER : childTime - a.startedAt
        const bDistance = b.startedAt == null || b.startedAt > childTime ? Number.MAX_SAFE_INTEGER : childTime - b.startedAt
        return aDistance - bDistance
      })
      const call = candidates[0]
      if (!call) continue
      matchedCalls.add(call.recordId)
      const childDescriptor = {
        sessionId: child.id,
        title: (child.title ?? '').trim() || '(无标题)',
        directory: child.directory,
      }
      call.subCalls = [...(call.subCalls ?? []), childDescriptor]
      if (call.tool) call.tool.hasSubCalls = true
    }

    const startedAt = firstStartedAt ?? session.time_created
    const endedAt = lastEndedAt ?? session.time_updated

    return {
      id: session.id,
      title: (session.title ?? '').trim() || firstUserText || '(无标题)',
      subtitle: 'opencode',
      directory: session.directory ?? '',
      agent: session.agent ?? undefined,
      model: parseModelIds(session.model)[0],
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      records,
      notes: [
        'opencode 只持久化消息与部件，不保存每次模型请求的完整上下文（system / messages / tools / options）',
        '精确捕获请求上下文需要 context hook 插件或 HTTP 代理抓包',
      ],
      ...(session.parent_id ? { parentSessionId: session.parent_id } : {}),
      childSessions: childSessions.map((child) => ({
        id: child.id,
        title: (child.title ?? '').trim() || '(无标题)',
        directory: child.directory,
        startedAt: new Date(child.time_created).toISOString(),
        agent: child.agent ?? undefined,
        model: parseModelIds(child.model)[0],
      })),
      stats: {
        turns: turn,
        records: records.length,
        tools,
        input,
        output,
        reasoning,
        cacheRead,
        cacheWrite,
        cost,
        durationMs: Math.max(0, endedAt - startedAt),
        models: [...modelSet],
      },
    }
  } finally {
    db.close()
  }
}


// ---------------------------------------------------------------------------
// 存储面板的会话预览（有界读取：只取开头若干条消息与片段）
// ---------------------------------------------------------------------------

const PREVIEW_MESSAGE_LIMIT = 24

interface PreviewSessionRow {
  id: string
  title: string | null
  directory: string | null
  time_created: number
  time_updated: number
}

/**
 * 读取单个 opencode 会话的开头内容，用于清理 / 归档前预览。
 * 只查询前 24 条消息及其片段，不加载整个会话；会话不存在返回 null。
 */
export async function getOpencodeSessionPreview(
  id: string,
  limit = 12,
  dbPath = OPENCODE_DB,
): Promise<SessionPreview | null> {
  if (!fs.existsSync(dbPath)) return null
  const max = Math.min(30, Math.max(1, limit))
  const db = new DatabaseSync(dbPath, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 3000')
  try {
    const session = db
      .prepare(
        `SELECT id, title, directory, time_created, time_updated
           FROM session_v2 WHERE id = ?`,
      )
      .get(id) as unknown as PreviewSessionRow | undefined
    if (!session) return null

    const fetched = db
      .prepare(
        `SELECT id, type, seq, time_created, time_updated, data
           FROM session_message WHERE session_id = ? ORDER BY seq ASC LIMIT ?`,
      )
      .all(id, PREVIEW_MESSAGE_LIMIT + 1) as unknown as MessageRow[]
    const hasMoreMessages = fetched.length > PREVIEW_MESSAGE_LIMIT
    const messages = fetched.slice(0, PREVIEW_MESSAGE_LIMIT)

    const partsByMessage = new Map<string, PartRow[]>()
    if (messages.length > 0) {
      const placeholders = messages.map(() => '?').join(',')
      const parts = db
        .prepare(
          `SELECT message_id, ordinal, type, time_created, time_updated, data
             FROM session_part
            WHERE session_id = ? AND message_id IN (${placeholders})
            ORDER BY message_id, ordinal ASC`,
        )
        .all(id, ...messages.map((m) => m.id)) as unknown as PartRow[]
      for (const part of parts) {
        const list = partsByMessage.get(part.message_id) ?? []
        list.push(part)
        partsByMessage.set(part.message_id, list)
      }
    }

    const items: SessionPreviewItem[] = []
    let dropped = false
    const push = (
      entryId: string,
      role: SessionPreviewRole,
      timestampMs: number,
      text: string,
      extra: { toolName?: string; isError?: boolean } = {},
    ) => {
      if (items.length >= max) {
        dropped = true
        return
      }
      const clipped = clipPreviewText(text)
      if (!clipped && !extra.toolName) return
      items.push({
        id: `${entryId}:${items.length}`,
        role,
        ...(Number.isFinite(timestampMs)
          ? { timestamp: new Date(timestampMs).toISOString() }
          : {}),
        text: clipped,
        ...(extra.toolName ? { toolName: extra.toolName } : {}),
        ...(extra.isError ? { isError: true } : {}),
      })
    }

    for (const row of messages) {
      if (items.length >= max) {
        dropped = true
        break
      }
      const data = parseJson<MessageData>(row.data) ?? {}
      const created = data.time?.created ?? row.time_created

      if (row.type === 'user') {
        push(row.id, 'user', created, data.text ?? '')
        continue
      }

      if (row.type === 'assistant') {
        const msgParts = partsByMessage.get(row.id) ?? []
        for (const part of msgParts) {
          if (items.length >= max) {
            dropped = true
            break
          }
          const pd = parseJson<PartData>(part.data) ?? {}
          const partType = pd.type ?? part.type
          if (partType === 'reasoning') {
            push(`${row.id}:${part.ordinal}`, 'thinking', part.time_created, pd.text ?? '')
          } else if (partType === 'text') {
            push(`${row.id}:${part.ordinal}`, 'assistant', part.time_created, pd.text ?? '')
          } else if (partType === 'tool') {
            const name = pd.name ?? 'tool'
            const status = pd.state?.status
            push(
              `${row.id}:${part.ordinal}`,
              'tool',
              part.time_created,
              toolSummary(name, pd.state?.input),
              { toolName: name },
            )
            const output = textOfContent(pd.state?.content)
            if (output) {
              push(
                `${row.id}:${part.ordinal}:result`,
                'toolResult',
                part.time_updated ?? part.time_created,
                output,
                { toolName: name, isError: status === 'error' },
              )
            }
          }
        }
        continue
      }

      if (row.type === 'system') {
        push(row.id, 'system', created, data.text ?? '')
      } else if (row.type === 'synthetic') {
        push(row.id, 'context', created, data.text ?? '')
      } else if (row.type === 'compaction') {
        push(row.id, 'compaction', created, data.summary ?? '')
      }
    }

    return {
      file: id,
      source: 'opencode',
      header: {
        id: session.id,
        timestamp: new Date(session.time_created).toISOString(),
        cwd: session.directory ?? '',
      },
      bytesRead: 0,
      truncated: hasMoreMessages || dropped,
      items,
    }
  } finally {
    db.close()
  }
}

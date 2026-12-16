/**
 * 会话 JSONL 的解析与统计。
 *
 * 这里是整个应用唯一的「数据加工 seam」：
 * - 读取到的原始文本 → 结构化条目 + 统计，全部在此完成；
 * - HTTP 层（server/index.ts）只负责读文件与返回 JSON，前端只负责渲染。
 * 纯函数、无副作用，便于单独测试与复用。
 */
import type {
  AgentMessage,
  SessionDetail,
  SessionEntry,
  SessionHeader,
  SessionStats,
  SessionSummary,
  TrajectoryRecord,
  TrajectoryUsage,
  TrajectoryView,
} from '../shared/types'

/** 会话名/用户消息的展示截断长度 */
const NAME_MAX_LEN = 60

/**
 * 把 JSONL 文本解析成「头 + 条目数组」。
 * 坏行跳过而非整体失败，保证查看器对轻微损坏的文件依然健壮。
 */
export function parseSessionText(text: string): {
  header: SessionHeader | null
  entries: SessionEntry[]
} {
  let header: SessionHeader | null = null
  const entries: SessionEntry[] = []

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue

    let obj: unknown
    try {
      obj = JSON.parse(trimmed)
    } catch {
      continue // 跳过无法解析的行
    }

    if (obj && typeof obj === 'object') {
      const record = obj as Record<string, unknown>
      if (record.type === 'session') {
        header = obj as SessionHeader
      } else {
        entries.push(obj as SessionEntry)
      }
    }
  }

  return { header, entries }
}

/**
 * 计算当前分支上的条目 id（从叶子回溯到根）。
 * pi 的会话是树结构，叶子 = 最后一条条目；被放弃的分支不在该路径上。
 */
export function activePathIds(entries: SessionEntry[]): string[] {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const ids: string[] = []
  let cur: SessionEntry | undefined = entries[entries.length - 1]

  while (cur) {
    ids.push(cur.id)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return ids
}

/**
 * 从条目中提取用户消息的纯文本（用于会话名兜底）。
 */
function userText(message: AgentMessage): string {
  if (message.role !== 'user') return ''
  if (typeof message.content === 'string') return message.content

  let out = ''
  for (const block of message.content) {
    if (block.type === 'text') out += block.text + '\n'
  }
  return out.trimEnd()
}

/** 取会话展示名：优先 /name 设置，否则首条用户消息 */
function sessionName(entries: SessionEntry[]): string {
  // 1) 最新的 session_info 条目（/name 命令写入）
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.type === 'session_info') return e.name
  }
  // 2) 第一条用户消息
  for (const e of entries) {
    if (e.type === 'message' && e.message.role === 'user') {
      const text = userText(e.message).replace(/\s+/g, ' ')
      return text.length > NAME_MAX_LEN ? text.slice(0, NAME_MAX_LEN) + '…' : text
    }
  }
  return '(空会话)'
}

/** 聚合所有条目，产出统计汇总 */
export function collectStats(entries: SessionEntry[]): SessionStats {
  const stats: SessionStats = {
    messageCount: 0,
    assistantTurns: 0,
    toolCalls: 0,
    thinkingChars: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    totalTokens: 0,
    totalCost: 0,
    durationMs: 0,
    models: [],
  }

  const models = new Set<string>()
  let t0: number | null = null
  let t1: number | null = null

  for (const e of entries) {
    const ts = e.timestamp ? new Date(e.timestamp).getTime() : NaN
    if (!Number.isNaN(ts)) {
      if (t0 === null || ts < t0) t0 = ts
      if (t1 === null || ts > t1) t1 = ts
    }

    if (e.type !== 'message') continue
    stats.messageCount++
    const m = e.message

    if (m.role === 'assistant') {
      stats.assistantTurns++
      if (m.model) models.add(m.model)

      const u = m.usage
      if (u) {
        stats.input += u.input || 0
        stats.output += u.output || 0
        stats.cacheRead += u.cacheRead || 0
        stats.cacheWrite += u.cacheWrite || 0
        stats.reasoning += u.reasoning || 0
        stats.totalTokens += u.totalTokens || 0
        stats.totalCost += u.cost?.total || 0
      }

      for (const block of m.content) {
        if (block.type === 'toolCall') stats.toolCalls++
        if (block.type === 'thinking') stats.thinkingChars += block.thinking.length
      }
    }
  }

  if (t0 !== null && t1 !== null) stats.durationMs = t1 - t0
  stats.models = [...models]
  return stats
}

/** 产出列表用的会话摘要 */
export function summarize(
  header: SessionHeader,
  entries: SessionEntry[],
  file: string,
): SessionSummary {
  const stats = collectStats(entries)
  return {
    file,
    id: header.id,
    name: sessionName(entries),
    startedAt: header.timestamp,
    messageCount: stats.messageCount,
    toolCalls: stats.toolCalls,
    totalTokens: stats.totalTokens,
    totalCost: stats.totalCost,
    models: stats.models,
    durationMs: stats.durationMs,
  }
}

/** 产出详情接口的完整轨迹数据 */
export function buildDetail(header: SessionHeader, entries: SessionEntry[]): SessionDetail {
  return {
    header,
    entries,
    activePathIds: activePathIds(entries),
    stats: collectStats(entries),
  }
}

// ---------------------------------------------------------------------------
// pi → Trajectory 视图（与 opencode 共用同一个前端 Trajectory 页面）
// ---------------------------------------------------------------------------

const TRAJ_PREVIEW_MAX = 140

/** ISO 时间 → epoch ms（无效返回 null） */
function tsOf(iso: string | undefined | null): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

/** 单行摘要：压平空白并截断 */
function clip(text: string, max = TRAJ_PREVIEW_MAX): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

/** 消息内容块 → 纯文本（图片等非文本块跳过） */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const out: string[] = []
  for (const block of content) {
    if (typeof block === 'string') {
      out.push(block)
      continue
    }
    if (block && typeof block === 'object') {
      const rec = block as Record<string, unknown>
      if (rec.type === 'text' && typeof rec.text === 'string') out.push(rec.text)
    }
  }
  return out.join('\n')
}

/** 工具调用按钮上的摘要：优先显示关键参数（命令 / 路径 / 查询） */
export function toolCallSummary(name: string, args: Record<string, unknown>): string {
  const keys = ['command', 'cmd', 'filePath', 'path', 'pattern', 'query', 'url', 'description']
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return `${name} · ${clip(value, 120)}`
  }
  const raw = JSON.stringify(args)
  return raw && raw !== '{}' ? `${name} · ${clip(raw, 100)}` : name
}

/**
 * 把 pi 的会话条目映射成 Trajectory 记录。
 *
 * pi 的时间信息比 opencode 少：只有条目级时间戳，没有首 token 时间，
 * 因此 TTFT / 解码耗时不展示，工具耗时按相邻条目的时间戳估算。
 */
export function buildPiTrajectory(
  header: SessionHeader,
  entries: SessionEntry[],
): TrajectoryView {
  const active = new Set(activePathIds(entries))
  const path = entries.filter((e) => active.has(e.id))

  /** 每条活动条目之后的下一条时间戳（估算工具/命令耗时用） */
  const nextTs = new Map<string, number | null>()
  for (let i = 0; i < path.length; i++) {
    nextTs.set(path[i].id, tsOf(path[i + 1]?.timestamp))
  }

  /** toolCallId → 工具结果（配对调用与结果，合并成一行） */
  const results = new Map<string, { text: string; ts: number | null; isError: boolean }>()
  for (const entry of path) {
    if (entry.type !== 'message') continue
    const message = entry.message
    if (message.role !== 'toolResult') continue
    results.set(message.toolCallId, {
      text: contentText(message.content),
      ts: tsOf(entry.timestamp),
      isError: message.isError,
    })
  }

  const records: TrajectoryRecord[] = []
  const push = (rec: Omit<TrajectoryRecord, 'index'>) => {
    records.push({ ...rec, index: records.length + 1 })
  }
  let turn = 0
  let step = 0
  let firstModel: string | undefined
  const models = new Set<string>()
  let firstStarted: number | null = null
  let lastEnded: number | null = null
  const touch = (start: number | null, end: number | null) => {
    if (start != null) firstStarted = firstStarted == null ? start : Math.min(firstStarted, start)
    if (end != null) lastEnded = lastEnded == null ? end : Math.max(lastEnded, end)
  }

  for (const entry of path) {
    const entryTs = tsOf(entry.timestamp)

    if (entry.type === 'message') {
      const message = entry.message
      const role = (message as { role: string }).role
      const msgTs = typeof message.timestamp === 'number' ? message.timestamp : null

      if (role === 'user') {
        turn += 1
        step = 0
        const text = contentText((message as { content?: unknown }).content)
        touch(entryTs, entryTs)
        push({
          kind: 'user',
          turn,
          step,
          recordId: `msg:${entry.id}`,
          startedAt: entryTs,
          endedAt: entryTs,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: clip(text) || '（空消息）',
          inputDetail: text || undefined,
        })
        continue
      }

      if (role === 'assistant') {
        const m = message as Extract<AgentMessage, { role: 'assistant' }>
        step += 1
        const start = msgTs ?? entryTs
        const end = entryTs ?? start
        const durationMs = start != null && end != null ? Math.max(0, end - start) : null
        const u = m.usage
        const usage: TrajectoryUsage = {
          input: u?.input ?? 0,
          output: u?.output ?? 0,
          reasoning: u?.reasoning ?? 0,
          cacheRead: u?.cacheRead ?? 0,
          cacheWrite: u?.cacheWrite ?? 0,
          cost: u?.cost?.total ?? 0,
        }
        if (m.model) {
          models.add(m.model)
          if (!firstModel) firstModel = m.model
        }

        const textParts: string[] = []
        const thinkingParts: string[] = []
        const children: Array<Omit<TrajectoryRecord, 'index'>> = []

        for (const block of m.content) {
          if (block.type === 'text') {
            textParts.push(block.text)
            children.push({
              kind: 'text',
              turn,
              step,
              recordId: `part:${entry.id}:text:${children.length}`,
              startedAt: start,
              endedAt: start,
              durationMs: 0,
              ttftMs: null,
              decodeMs: null,
              preview: clip(block.text) || '（空文本）',
              outputDetail: block.text,
            })
          } else if (block.type === 'thinking') {
            thinkingParts.push(block.thinking)
            children.push({
              kind: 'reasoning',
              turn,
              step,
              recordId: `part:${entry.id}:thinking:${children.length}`,
              startedAt: start,
              endedAt: start,
              durationMs: null,
              ttftMs: null,
              decodeMs: null,
              preview: clip(block.thinking, 120) || '（空思考）',
              thinkingDetail: block.thinking,
            })
          } else if (block.type === 'toolCall') {
            const result = results.get(block.id)
            const toolStart = end
            const toolEnd = result?.ts ?? null
            const toolDuration =
              toolStart != null && toolEnd != null ? Math.max(0, toolEnd - toolStart) : null
            const subCalls = block.name === 'subagent'
              ? entries.flatMap((candidate) => {
                if (candidate.type !== 'message' || candidate.message.role !== 'custom') return []
                const details = candidate.message.details
                if (!details || typeof details !== 'object') return []
                const record = details as Record<string, unknown>
                if (record.parentToolCallId !== block.id || typeof record.sessionId !== 'string') return []
                return [{
                  sessionId: record.sessionId,
                  title: typeof record.title === 'string' ? record.title : '子 Agent',
                  directory: typeof record.cwd === 'string' ? record.cwd : header.cwd ?? '',
                }]
              })
              : []
            children.push({
              kind: 'tool',
              turn,
              step,
              recordId: `part:${entry.id}:tool:${block.id}`,
              startedAt: toolStart,
              endedAt: toolEnd,
              durationMs: toolDuration,
              ttftMs: null,
              decodeMs: null,
              preview: toolCallSummary(block.name, block.arguments),
              inputDetail: JSON.stringify(block.arguments, null, 2),
              outputDetail: result?.text || undefined,
              tool: {
                callId: block.id,
                name: block.name,
                status: result ? (result.isError ? 'error' : 'completed') : 'pending',
                error: result?.isError ?? false,
                ...(subCalls.length > 0 ? { hasSubCalls: true } : {}),
              },
              ...(subCalls.length > 0 ? { subCalls } : {}),
            })
          }
        }

        touch(start, end)
        for (const child of children) touch(child.startedAt, child.endedAt)

        const outputDetail = textParts.join('\n\n')
        push({
          kind: 'assistant',
          turn,
          step,
          recordId: `msg:${entry.id}`,
          startedAt: start,
          endedAt: end,
          durationMs,
          ttftMs: null,
          decodeMs: null,
          model: m.model,
          provider: m.provider,
          finish: m.stopReason,
          usage,
          preview: clip(outputDetail) || '（仅工具调用）',
          outputDetail: outputDetail || undefined,
          thinkingDetail: thinkingParts.join('\n\n') || undefined,
        })
        for (const child of children) push(child)
        continue
      }

      if (role === 'bashExecution') {
        const m = message as Extract<AgentMessage, { role: 'bashExecution' }>
        const start = msgTs ?? entryTs
        const end = nextTs.get(entry.id) ?? start
        const durationMs = start != null && end != null ? Math.max(0, end - start) : null
        touch(start, end)
        push({
          kind: 'tool',
          turn,
          step,
          recordId: `msg:${entry.id}`,
          startedAt: start,
          endedAt: end,
          durationMs,
          ttftMs: null,
          decodeMs: null,
          preview: `bash · ${clip(m.command, 120)}`,
          inputDetail: m.command,
          outputDetail: m.output || undefined,
          tool: {
            callId: '',
            name: 'bash',
            status: m.cancelled ? 'cancelled' : (m.exitCode ?? 0) === 0 ? 'completed' : 'error',
            error: !m.cancelled && (m.exitCode ?? 0) !== 0,
          },
        })
        continue
      }

      if (role === 'system') {
        const text = contentText((message as { content?: unknown }).content)
        touch(entryTs, entryTs)
        push({
          kind: 'system',
          turn,
          step,
          recordId: `msg:${entry.id}`,
          startedAt: entryTs,
          endedAt: entryTs,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: clip(text) || '（空系统消息）',
          inputDetail: text || undefined,
        })
        continue
      }

      if (role === 'custom') {
        const text = contentText((message as { content?: unknown }).content)
        touch(entryTs, entryTs)
        push({
          kind: 'context',
          turn,
          step,
          recordId: `msg:${entry.id}`,
          startedAt: entryTs,
          endedAt: entryTs,
          durationMs: 0,
          ttftMs: null,
          decodeMs: null,
          preview: clip(text) || '（空上下文）',
          inputDetail: text || undefined,
        })
        continue
      }

      // toolResult 已与工具调用合并；其余角色忽略
      continue
    }

    if (entry.type === 'compaction') {
      touch(entryTs, entryTs)
      push({
        kind: 'compaction',
        turn,
        step,
        recordId: `entry:${entry.id}`,
        startedAt: entryTs,
        endedAt: entryTs,
        durationMs: 0,
        ttftMs: null,
        decodeMs: null,
        preview: `上下文压缩 · ${clip(entry.summary, 120)}`,
        outputDetail: entry.summary,
      })
      continue
    }

    if (entry.type === 'branch_summary') {
      touch(entryTs, entryTs)
      push({
        kind: 'compaction',
        turn,
        step,
        recordId: `entry:${entry.id}`,
        startedAt: entryTs,
        endedAt: entryTs,
        durationMs: 0,
        ttftMs: null,
        decodeMs: null,
        preview: `分支摘要 · ${clip(entry.summary, 120)}`,
        outputDetail: entry.summary,
      })
      continue
    }

    if (entry.type === 'custom_message') {
      const text = contentText(entry.content)
      touch(entryTs, entryTs)
      push({
        kind: 'context',
        turn,
        step,
        recordId: `entry:${entry.id}`,
        startedAt: entryTs,
        endedAt: entryTs,
        durationMs: 0,
        ttftMs: null,
        decodeMs: null,
        preview: clip(text) || '（空上下文）',
        inputDetail: text || undefined,
      })
      continue
    }

    // model_change / thinking_level_change / label / session_info 不进入轨迹表
  }

  let input = 0
  let output = 0
  let reasoning = 0
  let cacheRead = 0
  let cacheWrite = 0
  let cost = 0
  let tools = 0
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
  }

  const headerTs = tsOf(header.timestamp)
  const startedAt = firstStarted ?? headerTs ?? Date.now()
  const endedAt = lastEnded ?? startedAt

  return {
    id: header.id,
    subtitle: 'pi',
    title: sessionName(entries),
    directory: header.cwd ?? '',
    agent: undefined,
    model: firstModel,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    records,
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
      models: [...models],
    },
    notes: [
      'pi 的会话文件没有记录首 token 时间，因此不展示 TTFT / 解码耗时',
      '工具耗时按相邻条目的时间戳估算，可能包含排队等待',
    ],
  }
}

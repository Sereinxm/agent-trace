/**
 * opencode Trajectory 视图的纯函数：时间线投影、区间筛选、格式化。
 */
import type { TrajectoryKind, TrajectoryRecord } from '../types'

/** 时间线投影模式：actual = 真实开始/耗时；sequence = 每记录等宽槽位 */
export type TimelineMode = 'actual' | 'sequence'

/** 当前投影域下的一个区间（actual 为 epoch ms，sequence 为槽位号） */
export interface TimeRange {
  start: number
  end: number
}

export interface TimelineSpan {
  record: TrajectoryRecord
  start: number
  end: number
  lane: 0 | 1 | 2
  /** 助手条拆成 TTFT / 解码两段的切点；不可拆时为 null */
  ttftEnd: number | null
}

export interface TimelineModel {
  start: number
  end: number
  spans: TimelineSpan[]
}

/** Visible slice for a variable-height virtual list, expressed as [start, end). */
export interface VirtualWindow {
  start: number
  end: number
  top: number
  bottom: number
}

/**
 * Find the visible item window in a monotonic prefix-offset array.
 * `offsets[i]` is the item's top and `offsets[i + 1]` its bottom.
 */
export function findVirtualWindow(
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 8,
): VirtualWindow {
  const count = Math.max(0, offsets.length - 1)
  if (count === 0) return { start: 0, end: 0, top: 0, bottom: 0 }

  const lowerBound = (target: number): number => {
    let lo = 0
    let hi = count
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((offsets[mid + 1] ?? 0) <= target) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  const first = lowerBound(Math.max(0, scrollTop))
  const last = lowerBound(Math.max(0, scrollTop) + Math.max(0, viewportHeight))
  const start = Math.max(0, first - Math.max(0, overscan))
  const end = Math.min(count, Math.max(first + 1, last + overscan + 1))
  return {
    start,
    end,
    top: offsets[start] ?? 0,
    bottom: Math.max(0, (offsets[count] ?? 0) - (offsets[end] ?? 0)),
  }
}

/** 三条泳道：0 = 输入/思考/文本/系统，1 = 助手消息，2 = 工具 */
export function laneFor(kind: TrajectoryKind): 0 | 1 | 2 {
  if (kind === 'tool') return 2
  if (kind === 'assistant') return 1
  return 0
}

function splitPoint(record: TrajectoryRecord, start: number, end: number): number | null {
  if (record.kind !== 'assistant' || record.ttftMs == null) return null
  const ttftEnd = start + record.ttftMs
  if (ttftEnd <= start || ttftEnd >= end) return null
  return ttftEnd
}

/**
 * 把可见记录投影成时间线模型。
 * @param records - 已按搜索过滤的记录（保持原始顺序）
 * @param mode - 投影模式
 * @returns 模型，或记录为空/无时间信息时返回 null
 */
export function buildTimeline(
  records: readonly TrajectoryRecord[],
  mode: TimelineMode,
): TimelineModel | null {
  if (records.length === 0) return null

  if (mode === 'sequence') {
    const spans: TimelineSpan[] = records.map((record, i) => ({
      record,
      start: i,
      end: i + 1,
      lane: laneFor(record.kind),
      ttftEnd: splitPoint(record, i, i + 1),
    }))
    return { start: 0, end: records.length, spans }
  }

  let start = Infinity
  let end = -Infinity
  for (const r of records) {
    if (r.startedAt == null) continue
    start = Math.min(start, r.startedAt)
    end = Math.max(end, r.endedAt ?? r.startedAt)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  if (end <= start) end = start + 1

  const spans: TimelineSpan[] = records.map((record) => {
    const s = record.startedAt ?? start
    const e = Math.max(record.endedAt ?? record.startedAt ?? start, s)
    return {
      record,
      start: s,
      end: e,
      lane: laneFor(record.kind),
      ttftEnd: splitPoint(record, s, e),
    }
  })
  return { start, end, spans }
}

/** 搜索：匹配摘要、工具名、输入输出与思考全文（大小写不敏感） */
export function matchesQuery(record: TrajectoryRecord, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    record.preview,
    kindLabel(record.kind),
    record.tool?.name ?? '',
    record.tool?.status ?? '',
    record.thinkingDetail ?? '',
    record.outputDetail ?? '',
    record.inputDetail ?? '',
  ]
    .join('\n')
    .toLowerCase()
  return hay.includes(q)
}

/** 区间筛选：span 与选区有交集即保留（含零宽度的瞬时记录） */
export function intersectsRange(span: TimelineSpan, range: TimeRange): boolean {
  return span.end >= range.start && span.start <= range.end
}

/** 记录种类的中文标签 */
export function kindLabel(kind: TrajectoryKind): string {
  switch (kind) {
    case 'user':
      return '用户'
    case 'assistant':
      return '助手'
    case 'reasoning':
      return '思考'
    case 'text':
      return '文本'
    case 'tool':
      return '工具'
    case 'system':
      return '系统'
    case 'context':
      return '上下文'
    case 'compaction':
      return '已压缩'
  }
}

/** 毫秒 → 紧凑时长：850 → "850 ms"，9846 → "9.85 s" */
export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

/** 毫秒 → 整毫秒（检查器/悬停用）：9846 → "9,846 ms" */
export function formatExactMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return `${Math.round(ms).toLocaleString('en-US')} ms`
}

/** epoch ms → 时钟（时:分:秒.毫秒） */
export function formatClockMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const mss = String(d.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${mss}`
}

/** 解码吞吐：输出 token / 解码秒数；不可算时返回 '' */
export function throughput(record: TrajectoryRecord): string {
  if (record.decodeMs == null || record.decodeMs <= 0) return ''
  const out = record.usage?.output ?? 0
  if (out <= 0) return ''
  return `${(out / (record.decodeMs / 1000)).toFixed(1)} tok/s`
}

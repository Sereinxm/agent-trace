/**
 * 数字与时间的展示格式化工具（纯函数）。
 */

/** 大数字缩写：1234 → 1.2k，1234567 → 1.23M，1e9 → 1.23B */
export function formatNumber(n: number | null | undefined): string {
  if (n == null) return '0'
  const abs = Math.abs(n)
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}

/** 紧凑数字（用于顶栏/统计条）：k / M / B，保留单位换行不溢出 */
export function formatCompact(n: number | null | undefined): string {
  if (n == null) return '0'
  const abs = Math.abs(n)
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}

/** 毫秒 → 人类可读时长：850 → 850ms，65s → 1m5s */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return ''
  if (ms < 1000) return `${ms}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  return `${m}m${Math.round(s % 60)}s`
}

/** ISO 时间 → 本地短格式（月/日 时:分） */
export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** ISO 时间 → 相对时间（刚刚 / x 分钟前 / x 小时前 / x 天前，超一周回退到日期） */
export function formatRelative(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const diff = Date.now() - d.getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  const days = Math.floor(h / 24)
  if (days < 7) return `${days} 天前`
  return formatTime(iso)
}

/** ISO 时间 → 时钟（时:分:秒，24 小时制），用于轨迹逐条时间戳 */
export function formatClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('zh-CN', { hour12: false })
}

/** 8 位短 id（用于紧凑展示条目 id） */
export function shortId(id: string): string {
  return id.slice(0, 8)
}

/** 美元成本，四舍五入到 4 位；为 0 时返回空串（不展示） */
export function formatCost(n: number): string {
  return n > 0 ? `$${n.toFixed(4)}` : ''
}


/** 字节 → 可读大小：1536 → 1.5 KB，734003200 → 700 MB */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${unit === 0 ? value : value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`
}

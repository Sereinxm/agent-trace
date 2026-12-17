/**
 * 存储面板的会话预览：只读文件开头一段，不加载完整轨迹。
 *
 * 目的：归档前先看到「这段对话到底是什么」，而不是只凭文件名和大小做决定。
 * 上限（1 MB / 12 条）保证就算选中 94 MB 的大文件也能秒开；
 * 需要完整内容时再走 /api/session 的完整时间轴。
 */
import { promises as fs } from 'node:fs'
import type {
  SessionEntry,
  SessionPreview,
  SessionPreviewItem,
  SessionPreviewRole,
} from '../shared/types'
import { contentText, parseSessionText, toolCallSummary } from './parse'

export const PREVIEW_MAX_BYTES = 1024 * 1024
export const PREVIEW_DEFAULT_LIMIT = 12
const PREVIEW_TEXT_MAX = 600

export function clipPreviewText(text: string, max = PREVIEW_TEXT_MAX): string {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized
}

function hasText(text: string): boolean {
  return text.trim().length > 0
}

/** 把活动会话条目压成一组可读的预览项（用户 / 思考 / 工具 / 结果 / 助手文本） */
export function buildPreviewItems(
  entries: SessionEntry[],
  limit = PREVIEW_DEFAULT_LIMIT,
): SessionPreviewItem[] {
  const max = Math.min(30, Math.max(1, limit))
  const items: SessionPreviewItem[] = []

  const push = (
    entryId: string,
    role: SessionPreviewRole,
    timestamp: string,
    text: string,
    extra: { toolName?: string; isError?: boolean } = {},
  ) => {
    if (items.length >= max) return
    if (!hasText(text) && !extra.toolName) return
    items.push({
      id: `${entryId}:${items.length}`,
      role,
      timestamp,
      text: clipPreviewText(text),
      ...(extra.toolName ? { toolName: extra.toolName } : {}),
      ...(extra.isError ? { isError: true } : {}),
    })
  }

  for (const entry of entries) {
    if (items.length >= max) break

    if (entry.type === 'message') {
      const m = entry.message
      if (m.role === 'user') {
        push(entry.id, 'user', entry.timestamp, contentText(m.content))
      } else if (m.role === 'assistant') {
        for (const block of m.content) {
          if (items.length >= max) break
          if (block.type === 'thinking') {
            push(entry.id, 'thinking', entry.timestamp, block.thinking)
          } else if (block.type === 'text') {
            push(entry.id, 'assistant', entry.timestamp, block.text)
          } else if (block.type === 'toolCall') {
            push(entry.id, 'tool', entry.timestamp, toolCallSummary(block.name, block.arguments), {
              toolName: block.name,
            })
          }
        }
      } else if (m.role === 'toolResult') {
        push(entry.id, 'toolResult', entry.timestamp, contentText(m.content), {
          toolName: m.toolName,
          isError: m.isError,
        })
      } else if ((m as { role: string }).role === 'system') {
        push(entry.id, 'system', entry.timestamp, contentText((m as { content?: unknown }).content))
      } else if (m.role === 'custom') {
        push(entry.id, 'context', entry.timestamp, contentText(m.content))
      } else if (m.role === 'bashExecution') {
        push(entry.id, 'tool', entry.timestamp, m.command, { toolName: 'bash' })
      }
      continue
    }

    if (entry.type === 'compaction') {
      push(entry.id, 'compaction', entry.timestamp, entry.summary)
    } else if (entry.type === 'custom_message') {
      push(entry.id, 'context', entry.timestamp, contentText(entry.content))
    }
  }

  return items
}

/** 纯函数：解析一段会话文本（供测试与读取函数共用） */
export function parsePreviewText(
  file: string,
  text: string,
  limit = PREVIEW_DEFAULT_LIMIT,
): SessionPreview {
  const { header, entries } = parseSessionText(text)
  return {
    file,
    source: 'pi',
    header: header
      ? { id: header.id, timestamp: header.timestamp, cwd: header.cwd }
      : null,
    bytesRead: Buffer.byteLength(text, 'utf8'),
    truncated: false,
    items: buildPreviewItems(entries, limit),
  }
}

/** 读取文件开头最多 1 MB 生成预览；大文件不会被整体读入内存 */
export async function readSessionPreview(
  file: string,
  limit = PREVIEW_DEFAULT_LIMIT,
): Promise<SessionPreview> {
  const handle = await fs.open(file, 'r')
  try {
    const stat = await handle.stat()
    const toRead = Math.min(stat.size, PREVIEW_MAX_BYTES)
    const buffer = Buffer.alloc(toRead)
    const { bytesRead } = await handle.read(buffer, 0, toRead, 0)
    let text = buffer.subarray(0, bytesRead).toString('utf8')
    const truncated = stat.size > bytesRead
    if (truncated) {
      // 丢弃被字节上限截断的最后半行
      const cut = text.lastIndexOf('\n')
      text = cut >= 0 ? text.slice(0, cut) : ''
    }
    const { header, entries } = parseSessionText(text)
    return {
      file,
      source: 'pi',
      header: header
        ? { id: header.id, timestamp: header.timestamp, cwd: header.cwd }
        : null,
      bytesRead,
      truncated,
      items: buildPreviewItems(entries, limit),
    }
  } finally {
    await handle.close()
  }
}

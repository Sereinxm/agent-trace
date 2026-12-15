<!-- 单条轨迹条目：消息卡片 / 非消息事件行 -->
<script setup lang="ts">
import { computed } from 'vue'
import { Badge } from '@astryx-vue/core/Badge'
import type { BadgeVariant } from '@astryx-vue/core/Badge'
import { CodeBlock } from '@astryx-vue/core/Code'
import AssistantMessage from './AssistantMessage.vue'
import { formatNumber, formatClock, shortId } from '../lib/format'
import type {
  AssistantMessage as AssistantMessageType,
  SessionEntry,
  ToolResultMessage,
  UserMessage,
} from '../types'

const props = defineProps<{
  entry: SessionEntry
  /** 是否在当前分支上（非当前分支会被淡化） */
  active: boolean
}>()

const message = computed(() => (props.entry.type === 'message' ? props.entry.message : null))

const userMsg = computed<UserMessage | null>(() =>
  message.value?.role === 'user' ? message.value : null,
)
const assistantMsg = computed<AssistantMessageType | null>(() =>
  message.value?.role === 'assistant' ? message.value : null,
)
const toolMsg = computed<ToolResultMessage | null>(() =>
  message.value?.role === 'toolResult' ? message.value : null,
)

const roleClass = computed(() => {
  const m = message.value
  if (!m) return ''
  if (m.role === 'user') return 'user'
  if (m.role === 'assistant') return 'assistant'
  if (m.role === 'toolResult') return m.isError ? 'err' : 'tool'
  return 'other'
})
const roleLabel = computed(() => {
  const m = message.value
  if (!m) return ''
  if (m.role === 'user') return '用户'
  if (m.role === 'assistant') return '助手'
  if (m.role === 'toolResult') return '工具'
  return m.role
})
const roleVariant = computed<BadgeVariant>(() => {
  const c = roleClass.value
  if (c === 'user') return 'blue'
  if (c === 'assistant') return 'purple'
  if (c === 'tool') return 'green'
  if (c === 'err') return 'error'
  return 'neutral'
})

const userText = computed(() => {
  const m = userMsg.value
  if (!m) return ''
  if (typeof m.content === 'string') return m.content
  let out = ''
  for (const c of m.content) if (c.type === 'text') out += c.text + '\n'
  return out.trimEnd()
})

const toolText = computed(() => {
  const m = toolMsg.value
  if (!m) return ''
  let out = ''
  for (const c of m.content) if (c.type === 'text') out += c.text + '\n'
  return out.trimEnd()
})

const toolDetails = computed(() => {
  const m = toolMsg.value
  if (!m || m.details == null) return ''
  try {
    return JSON.stringify(m.details)
  } catch {
    return String(m.details)
  }
})

const pillText = computed(() => {
  const e = props.entry
  switch (e.type) {
    case 'model_change':
      return `模型切换 → ${e.provider}/${e.modelId}`
    case 'thinking_level_change':
      return `思考档位 → ${e.thinkingLevel}`
    case 'compaction':
      return `上下文压缩 · ${formatNumber(e.tokensBefore)} tokens 前`
    case 'branch_summary':
      return `分支摘要 · 自 ${shortId(e.fromId)}`
    case 'label':
      return `标签 ${e.label} → ${shortId(e.targetId)}`
    case 'session_info':
      return `会话名 ${e.name}`
    case 'custom':
      return `扩展状态 ${e.customType}`
    case 'custom_message':
      return `扩展注入 ${e.customType}`
    default:
      return `事件 ${e.type}`
  }
})
</script>

<template>
  <article class="entry" :class="{ off: !active }">
    <div v-if="message" class="card" :class="'role-' + roleClass">
      <header class="card-head">
        <Badge v-if="roleLabel" :variant="roleVariant" :label="roleLabel" />
        <span class="clock mono">{{ formatClock(entry.timestamp) }}</span>
        <span class="id mono">{{ shortId(entry.id) }}</span>
      </header>

      <div v-if="userMsg" class="user-text">{{ userText }}</div>

      <AssistantMessage v-else-if="assistantMsg" :message="assistantMsg" />

      <details v-else-if="toolMsg" class="tool-res">
        <summary>
          <Badge :variant="toolMsg.isError ? 'error' : 'green'" :label="toolMsg.toolName" />
          <span class="tool-id mono">{{ shortId(toolMsg.toolCallId) }}</span>
          <span class="tool-preview">{{ toolText.slice(0, 120).replace(/\s+/g, ' ') || '（空输出）' }}</span>
          <span v-if="toolMsg.isError" class="tool-error">失败</span>
        </summary>
        <div class="tool-body">
          <div v-if="toolDetails" class="tool-details mono">{{ toolDetails }}</div>
          <CodeBlock
            :code="toolText || '(no output)'"
            :has-language-label="false"
            is-wrapped
            :max-height="420"
            size="sm"
          />
        </div>
      </details>

      <CodeBlock
        v-else
        class="raw"
        :code="JSON.stringify(message, null, 2)"
        language="json"
        :has-language-label="false"
        is-wrapped
        :max-height="420"
        size="sm"
      />
    </div>

    <div v-else class="event-row">
      <span class="event-tag mono">{{ shortId(entry.id) }}</span>
      <span class="event-text">{{ pillText }}</span>
      <span class="event-clock mono">{{ formatClock(entry.timestamp) }}</span>
    </div>
  </article>
</template>

<style scoped>
.entry {
  transition: opacity 0.18s var(--ease);
}
.entry.off {
  opacity: 0.4;
}

.card {
  position: relative;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  padding: 11px 14px 12px;
  transition: border-color 0.14s var(--ease);
}
.card:hover {
  border-color: var(--line-strong);
}
.card::before {
  content: "";
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 2px;
  background: var(--line-strong);
}
.card.role-user::before { background: var(--user); }
.card.role-assistant::before { background: var(--assistant); }
.card.role-tool::before { background: var(--tool); }
.card.role-err::before { background: var(--danger); }

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 7px;
}
.clock {
  font-size: 10.5px;
  color: var(--faint);
}
.id {
  margin-left: auto;
  font-size: 10px;
  color: var(--faint);
  opacity: 0.75;
}

.user-text {
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
  font-size: 13px;
  line-height: 1.65;
}

.tool-res summary {
  display: flex;
  align-items: center;
  gap: 8px;
  list-style: none;
  cursor: pointer;
  min-width: 0;
}
.tool-res summary::-webkit-details-marker {
  display: none;
}
.tool-id {
  font-size: 10px;
  color: var(--faint);
  flex-shrink: 0;
}
.tool-preview {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tool-error {
  font-size: 10.5px;
  color: var(--danger);
  flex-shrink: 0;
}
.tool-body {
  margin-top: 8px;
}
.tool-details {
  font-size: 10.5px;
  color: var(--faint);
  margin-bottom: 6px;
  overflow-wrap: anywhere;
}
.event-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 2px;
  font-size: 11px;
  color: var(--faint);
}
.event-tag {
  color: var(--dim);
  font-size: 10px;
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: 3px;
  line-height: 1.6;
}
.event-text {
  color: var(--dim);
}
.event-clock {
  margin-left: auto;
  font-size: 10px;
  color: var(--faint);
}
</style>
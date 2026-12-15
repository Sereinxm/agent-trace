<!-- assistant 消息：思考块 + 工具调用 + 正文 + 用量脚注 -->
<script setup lang="ts">
import { inject, ref } from 'vue'
import type { Ref } from 'vue'
import { Badge } from '@astryx-vue/core/Badge'
import { Markdown } from '@astryx-vue/core/Markdown'
import CopyButton from './CopyButton.vue'
import { formatNumber } from '../lib/format'
import type { AssistantMessage } from '../types'

defineProps<{ message: AssistantMessage }>()

const expandThinking = inject<Ref<boolean>>('expandThinking', ref(false))

/** 工具调用入参 → 单行展示摘要 */
function toolLabel(name: string, args: Record<string, unknown>): string {
  if ((name === 'bash' || name === 'shell') && typeof args.command === 'string') return args.command
  if (typeof args.path === 'string') return args.path
  if (typeof args.pattern === 'string') return args.pattern
  if (typeof args.query === 'string') return args.query
  return toolArgsText(name, args)
}

/** 工具调用入参 → 完整可复制文本（命令复制原文，其余格式化 JSON） */
function toolArgsText(name: string, args: Record<string, unknown>): string {
  if ((name === 'bash' || name === 'shell') && typeof args.command === 'string') return args.command
  try {
    return JSON.stringify(args, null, 2)
  } catch {
    return String(args)
  }
}

function usageText(u?: AssistantMessage['usage']): string {
  if (!u) return ''
  const parts: string[] = []
  if (u.input) parts.push(`in ${formatNumber(u.input)}`)
  if (u.output) parts.push(`out ${formatNumber(u.output)}`)
  if (u.cacheRead) parts.push(`cacheR ${formatNumber(u.cacheRead)}`)
  if (u.cacheWrite) parts.push(`cacheW ${formatNumber(u.cacheWrite)}`)
  if (u.reasoning) parts.push(`reason ${formatNumber(u.reasoning)}`)
  if (u.totalTokens) parts.push(`${formatNumber(u.totalTokens)} tok`)
  return parts.join(' · ')
}
</script>

<template>
  <div class="assistant">
    <div class="blocks">
      <template v-for="(b, i) in message.content" :key="i">
        <details v-if="b.type === 'thinking'" class="think" :open="expandThinking">
          <summary>
            <span class="think-dot" />
            <span class="think-label">思考</span>
            <span class="think-size mono">{{ formatNumber(b.thinking.length) }} 字符</span>
            <CopyButton class="copy" :text="b.thinking" />
          </summary>
          <div class="think-body">{{ b.thinking }}</div>
        </details>

        <div v-else-if="b.type === 'toolCall'" class="toolcall">
          <Badge variant="green" :label="b.name" />
          <span class="targs mono">{{ toolLabel(b.name, b.arguments) }}</span>
          <CopyButton class="copy" :text="toolArgsText(b.name, b.arguments)" />
        </div>

        <Markdown v-else-if="b.type === 'text'" class="md" :content="b.text" density="compact" />
      </template>
    </div>

    <footer class="footer">
      <span v-if="message.model" class="model mono">{{ message.model }}</span>
      <span v-if="message.usage" class="usage mono">{{ usageText(message.usage) }}</span>
      <span v-if="message.stopReason" class="stop mono">stop:{{ message.stopReason }}</span>
    </footer>
  </div>
</template>

<style scoped>
.blocks {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 思考 */
.think {
  border: 1px solid var(--think-line);
  border-left: 2px solid var(--think);
  border-radius: var(--r-sm);
  background: var(--think-soft);
  padding: 6px 10px;
}
.think summary {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  list-style: none;
  font-size: 11px;
  color: var(--dim);
}
.think summary::-webkit-details-marker {
  display: none;
}
.think-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--think);
}
.think-label {
  color: var(--think);
  font-weight: 550;
}
.think-size {
  font-size: 10px;
  color: var(--faint);
}
.think summary .copy {
  margin-left: auto;
}
.think-body {
  margin-top: 7px;
  padding: 2px 2px 4px;
  color: var(--text-2);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 460px;
  overflow-y: auto;
}

/* 工具调用 */
.toolcall {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 5px 9px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  font-family: var(--font-mono);
  font-size: 11.5px;
}
.targs {
  flex: 1;
  min-width: 0;
  color: var(--dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toolcall .copy {
  flex-shrink: 0;
}

/* 正文 markdown：排版交给 Astryx Markdown，只约束宽度与颜色 */
.md {
  word-break: break-word;
  color: var(--text);
}

/* 脚注 */
.footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  font-size: 10.5px;
  color: var(--faint);
}
.footer .model {
  color: var(--assistant);
  opacity: 0.85;
}
.footer .stop {
  color: var(--dim);
}
</style>
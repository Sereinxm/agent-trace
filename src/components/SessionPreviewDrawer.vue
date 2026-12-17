<!-- 会话预览抽屉：pi / opencode 共用，只读展示会话开头内容 -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Badge } from '@astryx-vue/core/Badge'
import { Button } from '@astryx-vue/core/Button'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { IconButton } from '@astryx-vue/core/IconButton'
import { Spinner } from '@astryx-vue/core/Spinner'
import { Text } from '@astryx-vue/core/Text'
import { fetchOpencodeSessionPreview, fetchSessionPreview } from '../api'
import { formatBytes, formatRelative, formatTime } from '../lib/format'
import type { SessionPreview, SessionPreviewRole } from '../types'

const props = defineProps<{
  source: 'pi' | 'opencode'
  /** pi 为文件路径，opencode 为 session id */
  file: string
  name: string
  project: string
  sizeBytes: number
  modifiedAt: string
  nested?: boolean
  selected?: boolean
  canSelect?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'toggle-select'): void
  (e: 'open-full'): void
}>()

const preview = ref<SessionPreview | null>(null)
const loading = ref(true)
const error = ref('')
let seq = 0

const ROLE_LABELS: Record<SessionPreviewRole, string> = {
  user: '用户',
  assistant: '助手',
  thinking: '思考',
  tool: '工具调用',
  toolResult: '工具结果',
  system: '系统',
  context: '上下文',
  compaction: '压缩摘要',
}

function roleLabel(role: SessionPreviewRole): string {
  return ROLE_LABELS[role] ?? role
}

async function load() {
  const token = ++seq
  loading.value = true
  error.value = ''
  preview.value = null
  try {
    const data =
      props.source === 'pi'
        ? await fetchSessionPreview(props.file)
        : await fetchOpencodeSessionPreview(props.file)
    if (token !== seq) return
    preview.value = data
  } catch (e) {
    if (token !== seq) return
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (token === seq) loading.value = false
  }
}

watch(() => [props.source, props.file] as const, load, { immediate: true })

function close() {
  seq += 1
  emit('close')
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  seq += 1
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="preview-scrim" aria-hidden="true" @click="close" />
  <aside
    class="preview-panel"
    role="dialog"
    aria-modal="true"
    :aria-label="`会话预览：${name}`"
  >
    <header class="preview-head">
      <div class="preview-heading">
        <span class="preview-kicker">会话预览</span>
        <h2 class="preview-title" :title="name">{{ name }}</h2>
        <p class="preview-sub" :title="file">
          {{ project }} · {{ formatBytes(sizeBytes) }} · 最后活跃 {{ formatRelative(modifiedAt) }}
        </p>
      </div>
      <IconButton label="关闭预览" tooltip="关闭预览" size="sm" variant="ghost" @click="close">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path
            d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linecap="round"
          />
        </svg>
      </IconButton>
    </header>

    <div class="preview-meta">
      <span v-if="nested" class="nested">子会话</span>
      <span v-if="preview?.header?.timestamp" class="preview-meta-item">
        开始 {{ formatTime(preview.header.timestamp) }}
      </span>
      <span v-if="preview?.truncated && source === 'pi'" class="preview-meta-item">
        读取 {{ formatBytes(preview.bytesRead) }} / {{ formatBytes(sizeBytes) }}
      </span>
      <Badge v-if="preview?.truncated" variant="warning" label="仅预览开头" />
    </div>

    <div class="preview-body">
      <div v-if="loading" class="preview-status">
        <Spinner size="sm" />
        <Text type="supporting" size="sm">正在读取会话开头…</Text>
      </div>
      <div v-else-if="error" class="preview-status preview-error">
        <Text type="supporting" size="sm">{{ error }}</Text>
        <Button variant="secondary" size="sm" label="重试" @click="load" />
      </div>
      <template v-else-if="preview">
        <ol v-if="preview.items.length" class="preview-list">
          <li
            v-for="item in preview.items"
            :key="item.id"
            class="preview-item"
            :class="[`r-${item.role}`, { err: item.isError }]"
          >
            <div class="preview-item-head">
              <span class="preview-role">{{ roleLabel(item.role) }}</span>
              <span v-if="item.toolName" class="preview-tool mono">{{ item.toolName }}</span>
              <span v-if="item.timestamp" class="preview-time mono">
                {{ formatTime(item.timestamp) }}
              </span>
            </div>
            <p class="preview-text">{{ item.text }}</p>
          </li>
        </ol>
        <EmptyState
          v-else
          is-compact
          title="文件开头没有可预览的消息"
          description="可以打开完整时间轴查看全部内容。"
        />
        <p v-if="preview.truncated && source === 'pi'" class="preview-note">
          这里只读取了文件开头 {{ formatBytes(preview.bytesRead) }}（文件共
          {{ formatBytes(sizeBytes) }}），完整内容请打开时间轴。
        </p>
        <p v-else-if="preview.truncated" class="preview-note">
          仅展示会话开头的内容，完整内容请点击「打开完整时间轴」。
        </p>
        <p v-else class="preview-note">显示会话开头的 {{ preview.items.length }} 条内容。</p>
      </template>
    </div>

    <footer class="preview-foot">
      <p v-if="source === 'pi'" class="preview-tip">
        归档会把此文件<strong>移动到归档目录</strong>，不会删除。
      </p>
      <p v-else class="preview-tip">
        opencode 会话存于 SQLite，当前为<strong>只读预览</strong>，不会修改数据库。
      </p>
      <div class="preview-actions">
        <Button
          v-if="canSelect"
          variant="secondary"
          size="sm"
          :label="selected ? '取消选择' : '选择此会话'"
          @click="emit('toggle-select')"
        />
        <Button variant="primary" size="sm" label="打开完整时间轴" @click="emit('open-full')" />
      </div>
    </footer>
  </aside>
</template>

<style scoped>
.preview-scrim {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: rgba(0, 0, 0, 0.48);
  animation: scrim-in 0.16s var(--ease);
}
.preview-panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 41;
  width: min(480px, 100%);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-left: 1px solid var(--line);
  box-shadow: -18px 0 48px rgba(0, 0, 0, 0.35);
  animation: panel-in 0.18s var(--ease);
}
@keyframes scrim-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes panel-in {
  from { transform: translateX(18px); opacity: 0; }
  to { transform: none; opacity: 1; }
}
.preview-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.preview-heading {
  flex: 1;
  min-width: 0;
}
.preview-kicker {
  display: block;
  font-size: 10px;
  letter-spacing: 0.08em;
  color: var(--faint);
  text-transform: uppercase;
}
.preview-title {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.preview-sub {
  margin: 4px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--dim);
  overflow-wrap: anywhere;
}
.preview-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 16px;
  border-bottom: 1px solid var(--line-soft);
  font-size: 10.5px;
  color: var(--faint);
  flex-shrink: 0;
}
.preview-meta-item {
  white-space: nowrap;
}
.nested {
  font-size: 9.5px;
  color: var(--accent);
  border: 1px solid var(--accent-line);
  border-radius: 3px;
  padding: 0 4px;
  white-space: nowrap;
}
.preview-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
}
.preview-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 18px 0;
  color: var(--dim);
}
.preview-error {
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.preview-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.preview-item {
  border: 1px solid var(--line-soft);
  border-left: 2px solid var(--line-strong);
  border-radius: var(--r-sm);
  background: var(--surface-2);
  padding: 7px 10px;
}
.preview-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-bottom: 4px;
}
.preview-role {
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.04em;
  color: var(--text-2);
}
.preview-tool {
  font-size: 9.5px;
  color: var(--faint);
  background: var(--surface-3);
  border: 1px solid var(--line-soft);
  border-radius: 3px;
  padding: 0 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-time {
  margin-left: auto;
  font-size: 9.5px;
  color: var(--faint);
  white-space: nowrap;
}
.preview-text {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow-y: auto;
}
.preview-item.r-user { border-left-color: var(--user); }
.preview-item.r-assistant { border-left-color: var(--assistant); }
.preview-item.r-thinking {
  border-color: var(--think-line);
  border-left-color: var(--think);
  background: var(--think-soft);
}
.preview-item.r-tool { border-left-color: var(--tool); }
.preview-item.r-toolResult {
  border-left-color: var(--cyan);
  background: rgba(139, 233, 253, 0.04);
}
.preview-item.r-system,
.preview-item.r-context { border-left-color: var(--faint); }
.preview-item.r-compaction {
  border-left-color: var(--pink);
  background: rgba(255, 121, 198, 0.05);
}
.preview-item.err {
  border-left-color: var(--danger);
  background: var(--danger-soft);
}
.preview-item.r-user .preview-role { color: var(--user); }
.preview-item.r-assistant .preview-role { color: var(--assistant); }
.preview-item.r-thinking .preview-role { color: var(--think); }
.preview-item.r-tool .preview-role { color: var(--tool); }
.preview-item.r-toolResult .preview-role { color: var(--cyan); }
.preview-item.r-compaction .preview-role { color: var(--pink); }
.preview-item.err .preview-role { color: var(--danger); }
.preview-item.r-user .preview-text { color: var(--text); }
.preview-note {
  margin: 12px 0 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--faint);
}
.preview-foot {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 16px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface);
}
.preview-tip {
  margin: 0;
  font-size: 10.5px;
  color: var(--dim);
}
.preview-tip strong {
  color: var(--text-2);
  font-weight: 550;
}
.preview-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
@media (max-width: 700px) {
  .preview-panel {
    width: 100%;
    border-left: none;
  }
}
</style>

<!-- 记录检查器：概览 / 参数 / 思考 / 结果（Astryx TabList + MetadataList + CodeBlock） -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Badge } from '@astryx-vue/core/Badge'
import type { BadgeVariant } from '@astryx-vue/core/Badge'
import { TabList, Tab } from '@astryx-vue/core/TabList'
import { MetadataList, MetadataListItem } from '@astryx-vue/core/MetadataList'
import { CodeBlock } from '@astryx-vue/core/Code'
import { IconButton } from '@astryx-vue/core/IconButton'
import { Markdown } from '@astryx-vue/core/Markdown'
import CopyButton from './CopyButton.vue'
import { formatCompact, formatCost } from '../lib/format'
import { formatClockMs, formatExactMs, kindLabel, throughput } from '../lib/trajectory'
import type { TrajectoryRecord } from '../types'

const props = defineProps<{ record: TrajectoryRecord | null }>()
const emit = defineEmits<{ (e: 'close'): void }>()

type TabId = 'overview' | 'input' | 'thinking' | 'output'

const tabs = computed<Array<{ id: TabId; label: string }>>(() => {
  const r = props.record
  if (!r) return []
  const out: Array<{ id: TabId; label: string }> = [{ id: 'overview', label: '概览' }]
  if (r.inputDetail) out.push({ id: 'input', label: r.tool ? '参数' : '输入' })
  if (r.thinkingDetail) out.push({ id: 'thinking', label: '思考' })
  if (r.outputDetail) out.push({ id: 'output', label: r.tool ? '结果' : '输出' })
  return out
})

const tab = ref<TabId>('overview')
watch(
  () => props.record?.recordId,
  () => {
    tab.value = 'overview'
  },
)
watch(tabs, (list) => {
  if (!list.some((t) => t.id === tab.value)) tab.value = 'overview'
})

const KIND_BADGE: Record<TrajectoryRecord['kind'], BadgeVariant> = {
  user: 'blue',
  assistant: 'purple',
  reasoning: 'orange',
  text: 'cyan',
  tool: 'green',
  system: 'neutral',
  context: 'neutral',
  compaction: 'pink',
}

const badgeVariant = computed<BadgeVariant>(() =>
  props.record ? KIND_BADGE[props.record.kind] : 'neutral',
)

const rate = computed(() => (props.record ? throughput(props.record) : ''))

const content = computed(() => {
  const r = props.record
  if (!r) return ''
  if (tab.value === 'input') return r.inputDetail ?? ''
  if (tab.value === 'thinking') return r.thinkingDetail ?? ''
  if (tab.value === 'output') return r.outputDetail ?? ''
  return ''
})
const contentLabel = computed(() => tabs.value.find((t) => t.id === tab.value)?.label ?? '')

const usageItems = computed(() => {
  const u = props.record?.usage
  if (!u) return []
  const items = [
    { label: '输入', value: formatCompact(u.input) },
    { label: '输出', value: formatCompact(u.output) },
    { label: '缓存读', value: formatCompact(u.cacheRead) },
    { label: '缓存写', value: formatCompact(u.cacheWrite) },
  ]
  if (u.reasoning > 0) items.push({ label: '推理', value: formatCompact(u.reasoning) })
  if (u.cost > 0) items.push({ label: '成本', value: formatCost(u.cost) })
  return items
})

const timingItems = computed(() => {
  const r = props.record
  if (!r) return []
  const items = [
    { label: '开始', value: formatClockMs(r.startedAt) },
    { label: '结束', value: formatClockMs(r.endedAt) },
    { label: '总时长', value: formatExactMs(r.durationMs) },
  ]
  if (r.kind === 'assistant') {
    items.push({ label: '首 token', value: formatExactMs(r.ttftMs) })
    items.push({ label: '解码', value: formatExactMs(r.decodeMs) })
    if (rate.value) items.push({ label: '吞吐', value: rate.value })
  }
  return items
})

const contextItems = computed(() => {
  const r = props.record
  if (!r) return []
  const items: Array<{ label: string; value: string }> = []
  if (r.tool) {
    items.push({ label: '工具', value: r.tool.name })
    items.push({ label: '状态', value: r.tool.status })
    if (r.tool.callId) items.push({ label: '调用 id', value: r.tool.callId })
  }
  if (r.model) items.push({ label: '模型', value: `${r.provider ? r.provider + '/' : ''}${r.model}` })
  if (r.agent) items.push({ label: 'Agent', value: r.agent })
  if (r.finish) items.push({ label: '结束原因', value: r.finish })
  return items
})

function onTabChange(value: string) {
  tab.value = value as TabId
}
</script>

<template>
  <aside v-if="record" class="inspector" aria-label="记录详情">
    <header class="insp-head">
      <span class="idx mono">#{{ record.index }}</span>
      <Badge :variant="badgeVariant" :label="kindLabel(record.kind)" />
      <span v-if="record.tool" class="tool mono">{{ record.tool.name }}</span>
      <IconButton
        class="close"
        label="关闭详情"
        tooltip="关闭详情（Esc）"
        size="sm"
        variant="ghost"
        @click="emit('close')"
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="m2.5 2.5 7 7m0-7-7 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
        </svg>
      </IconButton>
    </header>

    <p class="preview">{{ record.preview }}</p>

    <div class="tabs">
      <TabList :value="tab" size="sm" overflow="visible" @update:value="onTabChange">
        <Tab v-for="t in tabs" :key="t.id" :value="t.id" :label="t.label" />
      </TabList>
    </div>

    <div class="body">
      <template v-if="tab === 'overview'">
        <section v-if="usageItems.length" class="block">
          <MetadataList :columns="3" title="用量">
            <MetadataListItem v-for="item in usageItems" :key="item.label" :label="item.label">
              <span class="value mono">{{ item.value }}</span>
            </MetadataListItem>
          </MetadataList>
        </section>

        <section class="block">
          <MetadataList :columns="1" :label="{ width: 72 }" title="计时">
            <MetadataListItem v-for="item in timingItems" :key="item.label" :label="item.label">
              <span class="value mono">{{ item.value }}</span>
            </MetadataListItem>
          </MetadataList>
        </section>

        <section v-if="contextItems.length" class="block">
          <MetadataList :columns="1" :label="{ width: 72 }" title="上下文">
            <MetadataListItem v-for="item in contextItems" :key="item.label" :label="item.label">
              <span class="value mono">{{ item.value }}</span>
            </MetadataListItem>
          </MetadataList>
        </section>

        <section v-if="record.subCalls?.length" class="block">
          <h3 class="block-title">子 Agent</h3>
          <ul class="sub-list">
            <li v-for="child in record.subCalls" :key="child.sessionId">
              <span class="sub-arrow">↳</span>
              <span class="sub-title">{{ child.title }}</span>
            </li>
          </ul>
        </section>
      </template>

      <section v-else class="content-block">
        <template v-if="tab === 'thinking'">
          <header class="content-head">
            <span>思考</span>
            <CopyButton :text="content" />
          </header>
          <Markdown :content="content" density="compact" />
        </template>
        <CodeBlock
          v-else
          :code="content"
          :title="contentLabel"
          :has-language-label="false"
          :has-copy-button="true"
          is-wrapped
          :max-height="420"
          size="sm"
        />
      </section>
    </div>
  </aside>
</template>

<style scoped>
.inspector {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--line);
  background: var(--bg-elev);
}

.insp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.idx {
  font-size: 10.5px;
  color: var(--faint);
}
.tool {
  font-size: 10.5px;
  color: var(--dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.close {
  margin-left: auto;
}

.preview {
  margin: 0;
  padding: 9px 14px 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-2);
  border-bottom: 1px solid var(--line);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  flex-shrink: 0;
}

.tabs {
  padding: 4px 8px 0;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
  overflow-x: auto;
}

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px 20px;
}

.block {
  margin-bottom: 18px;
}
.block:last-child {
  margin-bottom: 0;
}
.block-title {
  margin: 0 0 6px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--faint);
}
.value {
  color: var(--text);
  font-size: 11.5px;
}
.block :deep(dt),
.block :deep(.astryx-metadata-list-label) {
  color: var(--faint);
  font-size: 11px;
}

.sub-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sub-list li {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--surface);
  font-size: 11.5px;
  color: var(--text-2);
}
.sub-arrow {
  color: var(--accent);
  font-family: var(--font-mono);
}
.sub-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content-block {
  display: flex;
  flex-direction: column;
}
.content-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--faint);
}
</style>
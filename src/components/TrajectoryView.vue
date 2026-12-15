<!-- 会话 Trajectory：轮次记录表 + 时间线概览 + 检查器（DSH 风格，pi / opencode 共用） -->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { TextInput } from '@astryx-vue/core/TextInput'
import { SegmentedControl, SegmentedControlItem } from '@astryx-vue/core/SegmentedControl'
import { Toolbar } from '@astryx-vue/core/Toolbar'
import { Button } from '@astryx-vue/core/Button'
import { Badge } from '@astryx-vue/core/Badge'
import { Spinner } from '@astryx-vue/core/Spinner'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { Text } from '@astryx-vue/core/Text'
import TrajectoryInspector from './TrajectoryInspector.vue'
import TrajectoryTimeline from './TrajectoryTimeline.vue'
import { formatCompact, formatDuration, formatTime } from '../lib/format'
import {
  buildTimeline,
  findVirtualWindow,
  formatMs,
  intersectsRange,
  kindLabel,
  matchesQuery,
  type TimelineMode,
  type TimeRange,
} from '../lib/trajectory'
import type { TrajectoryRecord, TrajectoryView } from '../types'

const props = defineProps<{
  view: TrajectoryView | null
  loading: boolean
}>()

const emit = defineEmits<{
  (e: 'open-child', sessionId: string): void
  (e: 'open-parent', sessionId: string): void
}>()

/** 每次加载的记录页大小（长会话只挂载尾部窗口，向前分页） */
const PAGE_SIZE = 400
/** 虚拟列表固定行高，必须与 CSS 中的 .row / .turn-head 高度一致 */
const ROW_H = 38
const GROUP_H = 42

const query = ref('')
const mode = ref<TimelineMode>('sequence')
const selection = ref<TimeRange | null>(null)
const selectedIndex = ref<number | null>(null)
const collapsedGroups = ref<string[]>([])
const collapsedTools = ref<string[]>([])
const timelineVisible = ref(true)
const pageSize = ref(PAGE_SIZE)
const tableEl = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(600)

function reset(keepSelection = false) {
  query.value = ''
  mode.value = 'sequence'
  selection.value = null
  if (!keepSelection) selectedIndex.value = null
  collapsedGroups.value = []
  collapsedTools.value = []
  pageSize.value = PAGE_SIZE
}

watch(() => props.view?.id, () => reset())

watch(mode, () => {
  selection.value = null
})
watch(query, () => {
  pageSize.value = PAGE_SIZE
})

const records = computed(() => props.view?.records ?? [])

const filtered = computed(() => {
  const q = query.value.trim()
  if (!q) return records.value
  return records.value.filter((r) => matchesQuery(r, q))
})

/** 尾部窗口：长会话先只挂载最近 N 条 */
const windowed = computed(() => {
  const all = filtered.value
  if (all.length <= pageSize.value) return all
  return all.slice(all.length - pageSize.value)
})
const hiddenCount = computed(() => Math.max(0, filtered.value.length - windowed.value.length))

const timeline = computed(() => buildTimeline(windowed.value, mode.value))

const visible = computed(() => {
  if (!selection.value || !timeline.value) return windowed.value
  const range = selection.value
  const keep = new Set<number>()
  for (const sp of timeline.value.spans) {
    if (intersectsRange(sp, range)) keep.add(sp.record.index)
  }
  return windowed.value.filter((r) => keep.has(r.index))
})

interface RecordGroup {
  key: string
  label: string
  between: boolean
  rows: TrajectoryRecord[]
  tokens: number
  durationMs: number
  tools: number
}

/** 按轮次分组；独立压缩请求单独成组（「轮次之间」），保持时间顺序 */
const groups = computed<RecordGroup[]>(() => {
  const out: RecordGroup[] = []
  const seen = new Map<string, number>()
  let current: RecordGroup | null = null
  let lastBase: string | null = null
  let firstStart: number | null = null
  let lastEnd: number | null = null
  const flush = () => {
    if (!current) return
    current.durationMs = firstStart != null && lastEnd != null ? Math.max(0, lastEnd - firstStart) : 0
    out.push(current)
  }
  for (const r of visible.value) {
    const between = r.kind === 'compaction' && r.turn === 0
    const baseKey = between ? `between:${r.recordId}` : `turn:${r.turn}`
    let key: string
    if (current && lastBase === baseKey) {
      key = current.key
    } else {
      const occurrence = (seen.get(baseKey) ?? 0) + 1
      seen.set(baseKey, occurrence)
      key = occurrence > 1 ? `${baseKey}#${occurrence}` : baseKey
      lastBase = baseKey
    }
    if (!current || current.key !== key) {
      flush()
      current = {
        key,
        label: between ? '轮次之间' : `第 ${r.turn} 轮`,
        between,
        rows: [],
        tokens: 0,
        durationMs: 0,
        tools: 0,
      }
      firstStart = null
      lastEnd = null
    }
    current.rows.push(r)
    if (r.usage) current.tokens += r.usage.input + r.usage.output
    if (r.tool) current.tools += 1
    if (r.startedAt != null) firstStart = firstStart == null ? r.startedAt : Math.min(firstStart, r.startedAt)
    if (r.endedAt != null) lastEnd = lastEnd == null ? r.endedAt : Math.max(lastEnd, r.endedAt)
  }
  flush()
  return out
})

type VirtualItem =
  | { kind: 'group'; key: string; group: RecordGroup }
  | { kind: 'record'; key: string; record: TrajectoryRecord }
  | { kind: 'child'; key: string; sessionId: string; title: string; directory: string }

const virtualItems = computed<VirtualItem[]>(() => {
  const items: VirtualItem[] = []
  for (const group of groups.value) {
    items.push({ kind: 'group', key: `header:${group.key}`, group })
    if (collapsedGroups.value.includes(group.key)) continue
    for (const record of group.rows) {
      items.push({ kind: 'record', key: record.recordId, record })
      if (record.kind !== 'tool' || collapsedTools.value.includes(record.recordId)) continue
      for (const child of record.subCalls ?? []) {
        items.push({
          kind: 'child',
          key: `child:${record.recordId}:${child.sessionId}`,
          sessionId: child.sessionId,
          title: child.title,
          directory: child.directory,
        })
      }
    }
  }
  return items
})

const itemOffsets = computed(() => {
  const offsets = [0]
  for (const item of virtualItems.value) {
    offsets.push(offsets[offsets.length - 1] + (item.kind === 'group' ? GROUP_H : ROW_H))
  }
  return offsets
})

const virtualWindow = computed(() =>
  findVirtualWindow(itemOffsets.value, scrollTop.value, viewportHeight.value, 12),
)
const renderedItems = computed(() =>
  virtualItems.value.slice(virtualWindow.value.start, virtualWindow.value.end),
)

function onModeChange(...args: unknown[]) {
  mode.value = String(args[0]) as TimelineMode
}

function onTableScroll() {
  const el = tableEl.value
  if (!el) return
  scrollTop.value = el.scrollTop
  viewportHeight.value = el.clientHeight
}

function onResize() {
  onTableScroll()
}

const selectedRecord = computed<TrajectoryRecord | null>(() => {
  if (selectedIndex.value == null) return null
  return records.value.find((r) => r.index === selectedIndex.value) ?? null
})

function toggleGroup(key: string) {
  const i = collapsedGroups.value.indexOf(key)
  if (i >= 0) collapsedGroups.value.splice(i, 1)
  else collapsedGroups.value.push(key)
}

function toggleTool(recordId: string) {
  const i = collapsedTools.value.indexOf(recordId)
  if (i >= 0) collapsedTools.value.splice(i, 1)
  else collapsedTools.value.push(recordId)
}

function collapseAll() {
  collapsedGroups.value = groups.value.map((g) => g.key)
}
function expandAll() {
  collapsedGroups.value = []
  collapsedTools.value = []
}

async function loadEarlier() {
  const el = tableEl.value
  const previousHeight = el?.scrollHeight ?? 0
  const previousTop = el?.scrollTop ?? 0
  pageSize.value += PAGE_SIZE
  await nextTick()
  if (el) {
    el.scrollTop = previousTop + Math.max(0, el.scrollHeight - previousHeight)
    onTableScroll()
  }
}

function isSub(r: TrajectoryRecord): boolean {
  return r.kind === 'reasoning' || r.kind === 'text' || r.kind === 'tool'
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (selectedIndex.value != null) {
      selectedIndex.value = null
      return
    }
    if (selection.value) selection.value = null
  }
}

watch(selectedIndex, async (index) => {
  if (index == null) return
  const el = tableEl.value
  if (!el) return
  const itemIndex = virtualItems.value.findIndex(
    (item) => item.kind === 'record' && item.record.index === index,
  )
  if (itemIndex < 0) return
  await nextTick()
  let row = el.querySelector<HTMLElement>(`[data-record-index="${index}"]`)
  const box = el.getBoundingClientRect()
  if (!row) {
    // 目标行不在虚拟窗口里：先按固定行高定位，再判断是否需要二次校正。
    const rowTop = itemOffsets.value[itemIndex] ?? 0
    el.scrollTop = Math.max(0, rowTop - box.height / 2)
    onTableScroll()
    await nextTick()
    row = el.querySelector<HTMLElement>(`[data-record-index="${index}"]`)
  }
  if (!row) return
  const rect = row.getBoundingClientRect()
  if (rect.top < box.top || rect.bottom > box.bottom) {
    el.scrollTop += rect.top - box.top - (box.height - rect.height) / 2
    onTableScroll()
  }
})

watch(() => props.view?.id, async () => {
  await nextTick()
  const el = tableEl.value
  if (!el) return
  el.scrollTop = el.scrollHeight
  onTableScroll()
})

onMounted(async () => {
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onKey)
  if (window.innerHeight < 760) timelineVisible.value = false
  await nextTick()
  const el = tableEl.value
  if (el) {
    el.scrollTop = el.scrollHeight
    onTableScroll()
  }
})
onUnmounted(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="traj">
    <div v-if="loading || !view" class="loading-state">
      <Spinner size="md" />
      <Text type="supporting" size="sm">正在构建轨迹…</Text>
    </div>

    <template v-else>
      <!-- 标题区 -->
      <header class="traj-head">
        <div class="title-row">
          <h1 class="traj-title" :title="view.title">{{ view.title }}</h1>
          <div class="badges">
            <Badge v-if="view.subtitle" variant="neutral" :label="view.subtitle" />
            <Button
              v-if="view.parentSessionId"
              variant="ghost"
              size="sm"
              label="← 父会话"
              @click="emit('open-parent', view.parentSessionId!)"
            />
            <Badge v-for="m in view.stats.models.slice(0, 2)" :key="m" variant="neutral" :label="m" />
          </div>
        </div>
        <div class="meta-row">
          <span class="meta" :title="view.directory">
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M1 3.2c0-.6.4-1 1-1h2l1 1.2h5c.6 0 1 .4 1 1v4.6c0 .6-.4 1-1 1H2c-.6 0-1-.4-1-1V3.2Z" stroke="currentColor" stroke-width="1" />
            </svg>
            {{ view.directory || '—' }}
          </span>
          <span class="dot">·</span>
          <span class="meta mono">{{ formatTime(view.startedAt) }}</span>
          <span class="dot">·</span>
          <span class="meta">时长 <b class="mono">{{ formatDuration(view.stats.durationMs) }}</b></span>
          <template v-if="view.agent">
            <span class="dot">·</span>
            <span class="meta">agent <b class="mono">{{ view.agent }}</b></span>
          </template>
        </div>
        <p v-if="view.notes?.length" class="notes">{{ view.notes.join(' · ') }}</p>
      </header>

      <!-- 统计条：一行数字，不做卡片 -->
      <div class="stat-strip" role="list">
        <span class="stat" role="listitem"><i>轮次</i><b>{{ view.stats.turns }}</b></span>
        <span class="stat" role="listitem"><i>记录</i><b>{{ view.stats.records }}</b></span>
        <span class="stat" role="listitem"><i>工具</i><b>{{ view.stats.tools }}</b></span>
        <span class="stat" role="listitem"><i>输入</i><b>{{ formatCompact(view.stats.input) }}</b></span>
        <span class="stat" role="listitem"><i>输出</i><b>{{ formatCompact(view.stats.output) }}</b></span>
        <span class="stat" role="listitem"><i>缓存读</i><b>{{ formatCompact(view.stats.cacheRead) }}</b></span>
        <span v-if="view.stats.reasoning > 0" class="stat" role="listitem">
          <i>推理</i><b>{{ formatCompact(view.stats.reasoning) }}</b>
        </span>
        <span v-if="view.stats.cost > 0" class="stat cost" role="listitem">
          <i>成本</i><b>{{ view.stats.cost.toFixed(4) }}</b>
        </span>
        <span v-if="view.childSessions?.length" class="stat" role="listitem">
          <i>子 Agent</i><b>{{ view.childSessions.length }}</b>
        </span>
      </div>

      <!-- 工具栏 -->
      <Toolbar class="traj-bar" label="轨迹工具栏">
        <template #start>
          <div class="search">
            <TextInput
              label="搜索轨迹"
              is-label-hidden
              type="search"
              size="sm"
              start-icon="search"
              placeholder="搜索轨迹…"
              :model-value="query"
              has-clear
              width="262"
              @update:model-value="query = $event"
            />
          </div>
          <SegmentedControl
            :model-value="mode"
            label="时间线投影"
            size="sm"
            @update:model-value="onModeChange"
          >
            <SegmentedControlItem value="sequence" label="序列" />
            <SegmentedControlItem value="actual" label="实际时间" />
          </SegmentedControl>
          <Button
            v-if="selection"
            variant="ghost"
            size="sm"
            label="清除时间选区 ×"
            @click="selection = null"
          />
        </template>
        <template #end>
          <Button
            variant="ghost"
            size="sm"
            :label="timelineVisible ? '隐藏时间线' : '显示时间线'"
            @click="timelineVisible = !timelineVisible"
          />
          <Button variant="ghost" size="sm" label="展开轮次" @click="expandAll" />
          <Button variant="ghost" size="sm" label="收起轮次" @click="collapseAll" />
          <Button
            v-if="hiddenCount > 0"
            variant="secondary"
            size="sm"
            :label="`加载更早（${hiddenCount}）`"
            @click="loadEarlier"
          />
          <Text class="count" type="supporting" size="sm">{{ visible.length }} / {{ records.length }}</Text>
        </template>
      </Toolbar>

      <!-- 时间线 -->
      <TrajectoryTimeline
        v-if="timelineVisible"
        class="traj-timeline"
        :model="timeline"
        :mode="mode"
        :selection="selection"
        :selected-index="selectedIndex"
        @select-range="selection = $event"
        @select-record="selectedIndex = $event"
      />

      <!-- 记录表 + 检查器 -->
      <div class="workspace" :class="{ 'with-inspector': !!selectedRecord }">
        <div class="ledger">
          <div ref="tableEl" class="ledger-scroll" @scroll.passive="onTableScroll">
            <div class="spacer" :style="{ height: `${virtualWindow.top}px` }" />

            <template v-for="item in renderedItems" :key="item.key">
              <div
                v-if="item.kind === 'group'"
                class="turn-head"
                role="button"
                tabindex="0"
                @click="toggleGroup(item.group.key)"
                @keydown.enter.prevent="toggleGroup(item.group.key)"
                @keydown.space.prevent="toggleGroup(item.group.key)"
              >
                <span class="turn-caret" :class="{ collapsed: collapsedGroups.includes(item.group.key) }">▾</span>
                <span class="turn-label">{{ item.group.label }}</span>
                <span class="turn-meta">
                  {{ item.group.rows.length }} 条
                  <template v-if="item.group.tools"> · {{ item.group.tools }} 工具</template>
                  <template v-if="item.group.tokens"> · {{ formatCompact(item.group.tokens) }} tok</template>
                  <template v-if="item.group.durationMs"> · {{ formatDuration(item.group.durationMs) }}</template>
                </span>
              </div>

              <div
                v-else-if="item.kind === 'record'"
                :data-record-index="item.record.index"
                class="row"
                role="button"
                tabindex="0"
                :class="['k-' + item.record.kind, { sel: item.record.index === selectedIndex, sub: isSub(item.record) }]"
                @click="selectedIndex = item.record.index"
                @keydown.enter.prevent="selectedIndex = item.record.index"
                @keydown.space.prevent="selectedIndex = item.record.index"
              >
                <span class="idx mono">#{{ item.record.index }}</span>
                <span class="event">
                  <i class="dot" :class="'k-' + item.record.kind" />
                  <span class="kind">{{ kindLabel(item.record.kind) }}</span>
                  <span v-if="item.record.tool" class="tool-name">{{ item.record.tool.name }}</span>
                  <button
                    v-if="item.record.tool?.hasSubCalls"
                    class="mini-toggle"
                    :title="collapsedTools.includes(item.record.recordId) ? '展开子调用' : '收起子调用'"
                    @click.stop="toggleTool(item.record.recordId)"
                  >
                    {{ collapsedTools.includes(item.record.recordId) ? '▸' : '▾' }}
                  </button>
                </span>
                <span class="preview" :title="item.record.preview">{{ item.record.preview }}</span>
                <span class="metrics">
                  <span v-if="item.record.durationMs != null && item.record.durationMs > 0" class="metric">
                    {{ formatMs(item.record.durationMs) }}
                  </span>
                  <span
                    v-if="item.record.kind === 'assistant' && item.record.ttftMs != null"
                    class="metric ttft"
                    title="首 token 延迟"
                  >
                    ttft {{ formatMs(item.record.ttftMs) }}
                  </span>
                  <span
                  v-if="item.record.usage && item.record.usage.input + item.record.usage.output > 0"
                  class="metric tok"
                  title="输入 / 输出 token"
                >
                    {{ formatCompact(item.record.usage.input + item.record.usage.output) }} tok
                  </span>
                  <span v-if="item.record.tool?.error" class="metric err">错误</span>
                </span>
              </div>

              <button
                v-else
                class="child-row"
                :title="item.directory"
                @click="emit('open-child', item.sessionId)"
              >
                <span class="child-rail" />
                <span class="child-arrow">↳</span>
                <span class="child-label">子 Agent · {{ item.title }}</span>
                <span class="child-open">打开</span>
              </button>
            </template>

            <div class="spacer" :style="{ height: `${virtualWindow.bottom}px` }" />

            <EmptyState
              v-if="visible.length === 0"
              is-compact
              :title="records.length === 0 ? '这个会话没有可展示的记录' : '没有匹配的记录'"
              :description="records.length === 0 ? undefined : '调整搜索词或清除时间选区'"
            />
          </div>

        </div>

        <TrajectoryInspector :record="selectedRecord" @close="selectedIndex = null" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.traj {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.loading-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--dim);
  font-size: 12.5px;
}

/* ---------------- 标题 ---------------- */
.traj-head {
  padding: 16px 26px 0;
  min-width: 0;
  flex-shrink: 0;
}
.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.traj-title {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--dim);
}
.meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta b {
  color: var(--text-2);
  font-weight: 500;
}
.meta-row .dot {
  color: var(--faint);
}
.notes {
  margin: 7px 0 0;
  font-size: 11px;
  color: var(--faint);
  line-height: 1.5;
}

/* ---------------- 统计条 ---------------- */
.stat-strip {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0;
  margin: 12px 26px 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
  overflow: hidden;
}
.stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 8px 14px;
  border-right: 1px solid var(--line);
  white-space: nowrap;
}
.stat:last-child {
  border-right: none;
}
.stat i {
  font-style: normal;
  font-size: 10.5px;
  color: var(--faint);
  letter-spacing: 0.02em;
}
.stat b {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 550;
  color: var(--text);
}
.stat.cost b {
  color: var(--success);
}

/* ---------------- 工具栏 ---------------- */
.traj-bar {
  padding: 10px 26px 8px;
  flex-shrink: 0;
}
.traj-bar .count {
  min-width: 70px;
  text-align: right;
}

/* ---------------- 时间线 ---------------- */
.traj-timeline {
  margin: 0 26px 10px;
  flex-shrink: 0;
}

/* ---------------- 工作区 ---------------- */
.workspace {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  margin: 0 26px 20px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
  background: var(--surface);
}
.workspace.with-inspector {
  grid-template-columns: minmax(0, 1fr) var(--inspector-w);
}
.ledger {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.ledger-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.spacer {
  width: 100%;
}

/* 加载更早：贴在顶部中央的胶囊，不占布局行 */
/* ---------------- 轮次表头 / 行 ---------------- */
.turn-head {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 8px;
  height: var(--group-h);
  padding: 0 14px;
  background: var(--surface-2);
  border-bottom: 1px solid var(--line);
  border-top: 1px solid var(--line);
  cursor: pointer;
  user-select: none;
  font-size: 11.5px;
}
.turn-head:first-of-type {
  border-top: none;
}
.turn-head:hover {
  background: var(--surface-3);
}
.turn-head:focus-visible,
.row:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-line);
}
.turn-caret {
  color: var(--faint);
  font-size: 10px;
  transition: transform 0.14s var(--ease);
}
.turn-caret.collapsed {
  transform: rotate(-90deg);
}
.turn-label {
  font-weight: 600;
  color: var(--text-2);
  letter-spacing: 0.01em;
}
.turn-head:hover .turn-label {
  color: var(--text);
}
.turn-meta {
  margin-left: auto;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--faint);
  white-space: nowrap;
}

.row {
  display: grid;
  grid-template-columns: 50px 150px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  height: var(--row-h);
  padding: 0 14px;
  border-bottom: 1px solid var(--line-soft);
  cursor: pointer;
  transition: background 0.1s var(--ease);
}
.row:hover {
  background: var(--row-hover);
}
.row.sel {
  background: var(--accent-soft);
  box-shadow: inset 2px 0 0 var(--accent);
}
.idx {
  font-size: 10.5px;
  color: var(--faint);
}
.event {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  overflow: hidden;
}
.row.sub .event {
  padding-left: 14px;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--faint);
}
.dot.k-user { background: var(--user); }
.dot.k-assistant { background: var(--assistant); }
.dot.k-reasoning { background: var(--think); }
.dot.k-text { background: var(--cyan); }
.dot.k-tool { background: var(--tool); }
.dot.k-system { background: var(--system); }
.dot.k-context { background: var(--context); }
.dot.k-compaction { background: var(--compaction); }
.kind {
  font-size: 11.5px;
  color: var(--text-2);
  white-space: nowrap;
}
.row.k-assistant .kind { color: var(--assistant); }
.row.k-tool .kind { color: var(--tool); }
.row.k-reasoning .kind { color: var(--think); }
.tool-name {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mini-toggle {
  width: 16px;
  height: 16px;
  padding: 0;
  font-size: 9px;
  line-height: 1;
  color: var(--faint);
  background: var(--surface-3);
  border: 1px solid var(--line);
  border-radius: 3px;
}
.mini-toggle:hover {
  color: var(--text);
}
.preview {
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.row.sel .preview {
  color: var(--text);
}
.row.sub .preview {
  color: var(--dim);
}
.metrics {
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.metric {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--dim);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 6px;
}
.metric.ttft {
  color: var(--think);
  background: var(--think-soft);
  border-color: var(--think-line);
}
.metric.tok {
  color: var(--text-2);
}
.metric.err {
  color: var(--danger);
  background: var(--danger-soft);
  border-color: var(--danger-line);
}

/* 子 Agent 行 */
.child-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  height: var(--row-h);
  padding: 0 14px 0 64px;
  background: var(--accent-wash);
  border: none;
  border-bottom: 1px solid var(--line-soft);
  border-radius: 0;
  color: var(--dim);
  font-size: 11.5px;
  text-align: left;
}
.child-row:hover {
  background: var(--accent-soft);
  border-color: transparent;
  color: var(--text);
}
.child-rail {
  position: absolute;
  left: 40px;
  top: 8px;
  bottom: 8px;
  width: 1px;
  background: var(--line-strong);
}
.child-arrow {
  color: var(--accent);
  font-family: var(--font-mono);
}
.child-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.child-open {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--accent);
  opacity: 0;
  transition: opacity 0.12s var(--ease);
}
.child-row:hover .child-open {
  opacity: 1;
}

@media (max-width: 1240px) {
  .workspace.with-inspector {
    grid-template-columns: minmax(0, 1fr) 340px;
  }
}
@media (max-width: 1120px) {
  .row {
    grid-template-columns: 44px 128px minmax(0, 1fr) auto;
  }
  .metrics .tok {
    display: none;
  }
}
@media (max-width: 900px) {
  .traj-head, .traj-bar { padding-left: 16px; padding-right: 16px; }
  .stat-strip, .traj-timeline, .workspace { margin-left: 16px; margin-right: 16px; }
  .workspace.with-inspector {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    overflow-y: auto;
  }
  .workspace.with-inspector .ledger {
    min-height: 220px;
  }
  .workspace.with-inspector :deep(.inspector) {
    border-left: none;
    border-top: 1px solid var(--line);
  }
  .traj-title {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .row {
    grid-template-columns: 42px 118px minmax(0, 1fr);
  }
  .metrics {
    display: none;
  }
}

@media (max-height: 760px) {
  .traj-head { padding-top: 12px; }
  .notes { display: none; }
  .stat { padding: 6px 12px; }
  .traj-timeline { margin-bottom: 8px; }
}
</style>
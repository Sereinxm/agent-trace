<!-- 时间线概览：三条泳道 + 拖动框选 + 滚轮缩放 + 助手条拆 TTFT/解码 -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Card } from '@astryx-vue/core/Card'
import { Text } from '@astryx-vue/core/Text'
import { Badge } from '@astryx-vue/core/Badge'
import type { TimelineMode, TimelineModel, TimelineSpan, TimeRange } from '../lib/trajectory'
import { formatClockMs, formatExactMs, kindLabel } from '../lib/trajectory'

const props = defineProps<{
  model: TimelineModel | null
  mode: TimelineMode
  selection: TimeRange | null
  selectedIndex: number | null
}>()

const emit = defineEmits<{
  (e: 'select-range', range: TimeRange | null): void
  (e: 'select-record', index: number): void
}>()

const trackEl = ref<HTMLElement | null>(null)
const hovered = ref<TimelineSpan | null>(null)
const drag = ref<{ startPx: number; currentPx: number; width: number; left: number } | null>(null)
const pan = ref<{ startX: number; initialStart: number; initialEnd: number; width: number } | null>(null)
const zoom = ref<{ start: number; end: number } | null>(null)

const LANES: Array<0 | 1 | 2> = [0, 1, 2]

watch(
  () => [props.mode, props.model?.start, props.model?.end, props.model?.spans.length],
  () => {
    zoom.value = null
  },
)

const view = computed<{ start: number; end: number } | null>(() => {
  const m = props.model
  if (!m) return null
  const z = zoom.value
  if (!z) return { start: m.start, end: m.end }
  const start = Math.max(m.start, Math.min(z.start, m.end))
  const end = Math.min(m.end, Math.max(z.end, m.start))
  return end > start ? { start, end } : { start: m.start, end: m.end }
})

function laneSpans(lane: 0 | 1 | 2): TimelineSpan[] {
  const v = view.value
  if (!v) return []
  return (props.model?.spans ?? []).filter(
    (s) => s.lane === lane && s.end >= v.start && s.start <= v.end,
  )
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi)
}
function clamp01(v: number): number {
  return clamp(v, 0, 1)
}

function barStyle(sp: TimelineSpan) {
  const v = view.value
  if (!v) return {}
  const total = v.end - v.start || 1
  const left = ((Math.max(sp.start, v.start) - v.start) / total) * 100
  const right = ((Math.min(sp.end, v.end) - v.start) / total) * 100
  return {
    left: `${left}%`,
    width: `max(${Math.max(right - left, 0)}%, 3px)`,
  }
}

function segWidth(sp: TimelineSpan, from: number, to: number): string {
  const total = sp.end - sp.start || 1
  return `${((to - from) / total) * 100}%`
}

const dragBand = computed(() => {
  const d = drag.value
  if (!d || d.width <= 0) return null
  const a = Math.min(d.startPx, d.currentPx)
  const b = Math.max(d.startPx, d.currentPx)
  if (b - a < 1) return null
  return { left: `${a}px`, width: `${b - a}px` }
})

const selBand = computed(() => {
  const v = view.value
  const r = props.selection
  if (!v || !r || v.end <= v.start) return null
  const a = clamp01((r.start - v.start) / (v.end - v.start))
  const b = clamp01((r.end - v.start) / (v.end - v.start))
  return { left: `${a * 100}%`, width: `${Math.max(b - a, 0) * 100}%` }
})

const axisStart = computed(() => {
  const v = view.value
  if (!v) return ''
  return props.mode === 'actual' ? formatClockMs(v.start) : '#1'
})
const axisEnd = computed(() => {
  const v = view.value
  if (!v) return ''
  return props.mode === 'actual' ? formatClockMs(v.end) : `#${props.model?.end ?? ''}`
})

function onDown(e: PointerEvent) {
  if (!props.model) return
  const el = trackEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (e.button === 2) {
    e.preventDefault()
    if (zoom.value && props.mode === 'actual') {
      pan.value = {
        startX: e.clientX,
        initialStart: view.value?.start ?? props.model.start,
        initialEnd: view.value?.end ?? props.model.end,
        width: rect.width,
      }
      el.setPointerCapture(e.pointerId)
    } else {
      emit('select-range', null)
    }
    return
  }
  if (e.button !== 0) return
  const px = clamp(e.clientX - rect.left, 0, rect.width)
  drag.value = { startPx: px, currentPx: px, width: rect.width, left: rect.left }
  el.setPointerCapture(e.pointerId)
}

function onMove(e: PointerEvent) {
  const p = pan.value
  const model = props.model
  if (p && model && p.width > 0) {
    const full = model.end - model.start
    const span = p.initialEnd - p.initialStart
    const delta = ((e.clientX - p.startX) / p.width) * span
    let start = p.initialStart - delta
    let end = p.initialEnd - delta
    if (start < model.start) {
      start = model.start
      end = start + span
    }
    if (end > model.end) {
      end = model.end
      start = end - span
    }
    zoom.value = span >= full ? null : { start, end }
    return
  }
  const d = drag.value
  if (!d) return
  d.currentPx = clamp(e.clientX - d.left, 0, d.width)
}

function onUp(e: PointerEvent) {
  if (pan.value) {
    pan.value = null
    try {
      trackEl.value?.releasePointerCapture(e.pointerId)
    } catch {
      /* 指针已释放 */
    }
    return
  }
  const d = drag.value
  if (!d) return
  drag.value = null
  try {
    trackEl.value?.releasePointerCapture(e.pointerId)
  } catch {
    /* 指针已释放 */
  }
  if (Math.abs(d.currentPx - d.startPx) < 4) {
    emit('select-range', null)
    return
  }
  const v = view.value
  if (!v) return
  const a = Math.min(d.startPx, d.currentPx) / d.width
  const b = Math.max(d.startPx, d.currentPx) / d.width
  const span = v.end - v.start
  emit('select-range', { start: v.start + a * span, end: v.start + b * span })
}

/** 滚轮缩放可视域（仅实际时间模式）；双击复位 */
function onWheel(e: WheelEvent) {
  const m = props.model
  const v = view.value
  const el = trackEl.value
  if (!m || !v || !el || props.mode !== 'actual') return
  e.preventDefault()
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
  const span = v.end - v.start
  const factor = e.deltaY > 0 ? 1.25 : 0.8
  const full = m.end - m.start
  const minSpan = Math.max(10, full / 200)
  const nextSpan = clamp(span * factor, minSpan, full)
  const anchor = v.start + ratio * span
  let start = anchor - ratio * nextSpan
  let end = start + nextSpan
  if (start < m.start) {
    start = m.start
    end = Math.min(m.end, start + nextSpan)
  }
  if (end > m.end) {
    end = m.end
    start = Math.max(m.start, end - nextSpan)
  }
  zoom.value = end - start >= full ? null : { start, end }
}

function onDblClick() {
  zoom.value = null
}
function onContextMenu(e: MouseEvent) {
  e.preventDefault()
  if (!zoom.value) emit('select-range', null)
}
function onBarClick(sp: TimelineSpan) {
  emit('select-record', sp.record.index)
}
function onBarDown(e: PointerEvent) {
  e.stopPropagation()
}

const hint = computed(() => {
  if (props.mode === 'actual') return '拖动框选 · 滚轮缩放 · 双击复位 · 右键平移'
  return '拖动框选时间范围 · 点击空白清除'
})
</script>

<template>
  <Card class="timeline" :class="{ 'is-empty': !model }" :padding="2" variant="default">
    <header class="tl-head">
      <Text type="supporting" size="sm" weight="semibold" class="tl-title">时间线</Text>
      <Text type="supporting" size="sm" class="tl-sub mono">{{ model ? model.spans.length : 0 }} spans</Text>
      <div class="tl-spacer" />
      <Badge v-if="selection" variant="blue" label="已选区间" />
    </header>

    <div class="tl-readout" :class="{ active: !!hovered }">
      <template v-if="hovered">
        <b class="mono">#{{ hovered.record.index }}</b>
        <span class="ro-kind">{{ kindLabel(hovered.record.kind) }}</span>
        <span class="ro-text">{{ hovered.record.preview }}</span>
        <template v-if="hovered.record.startedAt != null">
          <span class="ro-sep">·</span>开始 <span class="mono">{{ formatClockMs(hovered.record.startedAt) }}</span>
        </template>
        <template v-if="hovered.record.kind === 'assistant' && hovered.record.ttftMs != null">
          <span class="ro-sep">·</span>ttft <span class="mono">{{ formatExactMs(hovered.record.ttftMs) }}</span>
          <span class="ro-sep">/</span>解码 <span class="mono">{{ formatExactMs(hovered.record.decodeMs) }}</span>
        </template>
        <template v-else-if="hovered.record.durationMs != null">
          <span class="ro-sep">·</span>时长 <span class="mono">{{ formatExactMs(hovered.record.durationMs) }}</span>
        </template>
      </template>
      <template v-else>{{ hint }}</template>
    </div>

    <div v-if="!model" class="tl-empty">无计时数据</div>

    <template v-else>
      <div class="tl-body">
        <div class="tl-labels" aria-hidden="true">
          <span>输入</span>
          <span>助手</span>
          <span>工具</span>
        </div>
        <div
          ref="trackEl"
          class="tl-track"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="onUp"
          @wheel="onWheel"
          @dblclick="onDblClick"
          @contextmenu="onContextMenu"
        >
          <div v-for="lane in LANES" :key="lane" class="lane">
            <div
              v-for="sp in laneSpans(lane)"
              :key="sp.record.recordId"
              class="bar"
              :class="['b-' + sp.record.kind, { sel: sp.record.index === selectedIndex, err: sp.record.tool?.error }]"
              :style="barStyle(sp)"
              @pointerdown="onBarDown"
              @click.stop="onBarClick(sp)"
              @pointerenter="hovered = sp"
              @pointerleave="hovered = null"
            >
              <template v-if="sp.ttftEnd != null">
                <span class="seg-ttft" :style="{ width: segWidth(sp, sp.start, sp.ttftEnd) }" />
                <span class="seg-decode" :style="{ width: segWidth(sp, sp.ttftEnd, sp.end) }" />
              </template>
            </div>
          </div>
          <div v-if="selBand" class="band sel" :style="selBand" />
          <div v-if="dragBand" class="band drag" :style="dragBand" />
        </div>
      </div>
      <div class="tl-axis">
        <span class="mono">{{ axisStart }}</span>
        <span class="axis-mid">按开始时间投影</span>
        <span class="mono">{{ axisEnd }}</span>
      </div>
    </template>
  </Card>
</template>

<style scoped>
.timeline {
  overflow: hidden;
}

.tl-head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 22px;
  font-size: 11px;
  color: var(--faint);
}
.tl-title {
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.tl-sub {
  font-size: 10px !important;
  color: var(--faint) !important;
}
.tl-hint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--faint) !important;
}
.tl-spacer {
  flex: 1;
}

.tl-readout {
  height: 18px;
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  color: var(--faint);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.tl-readout.active {
  color: var(--dim);
}
.tl-readout b {
  color: var(--text);
  font-weight: 600;
}
.ro-kind {
  color: var(--text-2);
  font-weight: 500;
}
.ro-text {
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ro-sep {
  opacity: 0.5;
  margin: 0 1px;
}
.tl-readout .mono {
  color: var(--text-2);
}

.tl-empty {
  padding: 16px 4px 12px;
  text-align: center;
  font-size: 11.5px;
  color: var(--faint);
}

.tl-body {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 8px;
  margin-top: 4px;
}
.tl-labels {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 3px;
}
.tl-labels span {
  height: 12px;
  display: flex;
  align-items: center;
  font-size: 10px;
  color: var(--faint);
  letter-spacing: 0.04em;
}

.tl-track {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 3px 0;
  cursor: crosshair;
  user-select: none;
  touch-action: none;
  background-image: repeating-linear-gradient(
    to right,
    var(--line-soft) 0 1px,
    transparent 1px 12.5%
  );
  border-radius: 4px;
}
.lane {
  position: relative;
  height: 12px;
  border-radius: 3px;
  background: rgba(248, 248, 242, 0.03);
}
.bar {
  position: absolute;
  top: 1px;
  height: 10px;
  border-radius: 3px;
  overflow: hidden;
  display: flex;
  cursor: pointer;
  opacity: 0.72;
  transition: opacity 0.12s var(--ease), box-shadow 0.12s var(--ease);
}
.bar:hover {
  opacity: 1;
}
.bar.sel {
  opacity: 1;
  box-shadow: 0 0 0 1px var(--text), 0 0 0 3px var(--accent-soft);
}
.bar.err {
  box-shadow: inset 0 0 0 1px var(--danger);
}

.b-user { background: var(--user); }
.b-assistant { background: var(--assistant); }
.b-reasoning { background: var(--think); }
.b-text { background: var(--cyan); }
.b-tool { background: var(--tool); }
.b-tool.err { background: var(--danger); }
.b-system { background: var(--system); }
.b-context { background: var(--context); }
.b-compaction { background: var(--compaction); }

.seg-ttft,
.seg-decode {
  display: block;
  height: 100%;
}
.seg-ttft {
  background: rgba(0, 0, 0, 0.4);
}
.seg-decode {
  background: rgba(255, 255, 255, 0.2);
}

.band {
  position: absolute;
  top: 0;
  bottom: 0;
  pointer-events: none;
  border-radius: 2px;
}
.band.sel {
  background: rgba(189, 147, 249, 0.1);
  border-left: 1px solid var(--accent-line);
  border-right: 1px solid var(--accent-line);
}
.band.drag {
  background: rgba(189, 147, 249, 0.18);
  border-left: 1px solid var(--accent);
  border-right: 1px solid var(--accent);
}

.tl-axis {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 2px;
  padding-left: 42px;
  font-size: 10px;
  color: var(--faint);
}
.axis-mid {
  color: var(--faint);
  opacity: 0.7;
}
</style>
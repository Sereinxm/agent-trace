<!-- 侧栏：搜索 + 按项目分组的会话列表（Astryx TextInput / List / ListItem） -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { TextInput } from '@astryx-vue/core/TextInput'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { Spinner } from '@astryx-vue/core/Spinner'
import { Kbd } from '@astryx-vue/core/Kbd'
import { Text } from '@astryx-vue/core/Text'
import { formatCompact, formatRelative } from '../lib/format'
import type { ProjectGroup, SessionSummary } from '../types'

const props = defineProps<{
  groups: ProjectGroup[]
  selected: SessionSummary | null
  loading: boolean
  error: string
}>()

const emit = defineEmits<{
  (e: 'select', s: SessionSummary): void
  (e: 'retry'): void
}>()

const query = ref('')
const searchEl = ref<HTMLInputElement | null>(null)
const collapsed = ref<string[]>([])

const filtered = computed<ProjectGroup[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.groups
  return props.groups
    .map((g) => ({
      ...g,
      sessions: g.sessions.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          g.cwd.toLowerCase().includes(q) ||
          s.models.join(' ').toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.sessions.length > 0)
})

const total = computed(() => filtered.value.reduce((n, g) => n + g.sessions.length, 0))

function projectParts(cwd: string): { name: string; parent: string } {
  const parts = cwd.split('/').filter(Boolean)
  if (parts.length === 0) return { name: cwd || '/', parent: '' }
  return {
    name: parts[parts.length - 1],
    parent: parts.length > 1 ? '…/' + parts.slice(-2, -1)[0] : '',
  }
}

function toggleGroup(cwd: string) {
  const i = collapsed.value.indexOf(cwd)
  if (i >= 0) collapsed.value.splice(i, 1)
  else collapsed.value.push(cwd)
}

function onKey(e: KeyboardEvent) {
  const el = document.activeElement
  const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
  if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault()
    searchEl.value?.focus()
    searchEl.value?.select()
  } else if (e.key === 'Escape' && query.value) {
    query.value = ''
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="list">
    <div class="list-head">
      <div class="list-title">
        <Text type="supporting" size="sm" weight="semibold">会话</Text>
        <span class="count mono">{{ total }}</span>
      </div>
      <div class="search">
        <TextInput
          label="搜索会话"
          is-label-hidden
          type="search"
          size="sm"
          start-icon="search"
          placeholder="搜索会话 / 项目 / 模型"
          :model-value="query"
          has-clear
          width="100%"
          @update:model-value="query = $event"
        />
        <Kbd v-if="!query" class="search-kbd" keys="/" />
      </div>
    </div>

    <div v-if="loading" class="status">
      <Spinner size="sm" />
      <Text type="supporting" size="sm">正在读取会话…</Text>
    </div>
    <div v-else-if="error" class="status error">
      <Text type="supporting" size="sm" class="error-text">{{ error }}</Text>
      <button class="retry" @click="emit('retry')">重试</button>
    </div>
    <EmptyState
      v-else-if="filtered.length === 0"
      is-compact
      title="没有匹配的会话"
      description="试试项目名或模型名"
    />

    <div v-else class="scroll">
      <section v-for="g in filtered" :key="g.cwd" class="group">
        <div
          class="group-head"
          :title="g.cwd"
          role="button"
          tabindex="0"
          @click="toggleGroup(g.cwd)"
          @keydown.enter.prevent="toggleGroup(g.cwd)"
        >
          <svg
            class="chev"
            :class="{ collapsed: collapsed.includes(g.cwd) }"
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <path d="M2 3.6 5 6.6l3-3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="group-name">{{ projectParts(g.cwd).name }}</span>
          <span class="group-parent">{{ projectParts(g.cwd).parent }}</span>
          <span class="group-count mono">{{ g.sessions.length }}</span>
        </div>

        <div v-show="!collapsed.includes(g.cwd)" class="items">
          <button
            v-for="s in g.sessions"
            :key="s.file"
            class="item"
            :class="{ active: selected?.file === s.file }"
            @click="emit('select', s)"
          >
            <span class="item-name" :title="s.name">{{ s.name }}</span>
            <span class="item-meta">
              <span class="rel">{{ formatRelative(s.startedAt) }}</span>
              <span class="dot">·</span>
              <span class="mono">{{ s.messageCount }} 条</span>
              <span class="dot">·</span>
              <span class="mono">{{ formatCompact(s.totalTokens) }} tok</span>
              <span v-if="s.models.length" class="model" :title="s.models.join(', ')">
                {{ s.models[0] }}
              </span>
            </span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.list-head {
  flex-shrink: 0;
  padding: 14px 12px 10px;
  border-bottom: 1px solid var(--line);
}
.list-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 9px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.list-title :deep([class*='astryx-text']) {
  color: var(--dim);
}
.count {
  font-size: 10px;
  color: var(--faint);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 0 7px;
}
.search {
  position: relative;
}
.search-kbd {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
}

.status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 26px 16px;
  color: var(--dim);
}
.status.error {
  flex-direction: column;
}
.error-text {
  color: var(--danger) !important;
}
.retry {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--surface-2);
  color: var(--text-2);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.retry:hover {
  color: var(--text);
  border-color: var(--line-strong);
}

.scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0 16px;
}
.group {
  padding-bottom: 2px;
}
.group-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px 5px;
  background: var(--bg-elev);
  cursor: pointer;
  user-select: none;
  font-size: 11.5px;
  color: var(--text-2);
}
.group-head:hover .group-name {
  color: var(--text);
}
.group-head:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-line);
}
.chev {
  color: var(--faint);
  transition: transform 0.14s var(--ease);
  flex-shrink: 0;
}
.chev.collapsed {
  transform: rotate(-90deg);
}
.group-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-parent {
  color: var(--faint);
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
.group-count {
  color: var(--faint);
  font-size: 10px;
  flex-shrink: 0;
}

.items {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 6px;
}
.item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  height: auto;
  padding: 7px 10px 7px 12px;
  background: transparent;
  border: none;
  border-radius: var(--r-sm);
  text-align: left;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s var(--ease), color 0.12s var(--ease);
}
.item:hover {
  background: var(--surface);
  color: var(--text);
}
.item.active {
  background: var(--accent-soft);
  color: var(--text);
}
.item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
}
.item:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent-line);
}
.item-name {
  width: 100%;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.35;
  color: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.item-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  font-family: var(--font-sans);
  font-size: 10.5px;
  color: var(--faint);
  white-space: nowrap;
  overflow: hidden;
}
.item-meta .rel {
  color: var(--dim);
  flex-shrink: 0;
}
.item-meta .dot {
  opacity: 0.5;
}
.item-meta .model {
  margin-left: auto;
  max-width: 52%;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--faint);
  font-family: var(--font-mono);
  font-size: 10px;
}
</style>
<!-- 存储面板 · opencode 只读视图：按项目 / 会话估算占用 + 数据库 / 快照 / 日志统计 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Button } from '@astryx-vue/core/Button'
import { Card } from '@astryx-vue/core/Card'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { Spinner } from '@astryx-vue/core/Spinner'
import { Text } from '@astryx-vue/core/Text'
import SessionPreviewDrawer from './SessionPreviewDrawer.vue'
import { fetchOpencodeStorage } from '../api'
import { formatBytes, formatRelative } from '../lib/format'
import type {
  OpencodeStorageProject,
  OpencodeStorageSession,
  OpencodeStorageSummary,
} from '../types'

const emit = defineEmits<{ (e: 'open-session', id: string, name: string): void }>()

const summary = ref<OpencodeStorageSummary | null>(null)
const loading = ref(true)
const error = ref('')
const collapsed = ref<string[]>([])
const previewSession = ref<OpencodeStorageSession | null>(null)

const topMax = computed(() => summary.value?.topSessions[0]?.sizeBytes ?? 1)
const dbTotal = computed(() =>
  summary.value ? summary.value.dbBytes + summary.value.walBytes : 0,
)
const otherBytes = computed(() =>
  summary.value
    ? summary.value.toolOutputBytes + summary.value.logBytes + summary.value.shellBytes
    : 0,
)

async function load() {
  loading.value = true
  error.value = ''
  try {
    summary.value = await fetchOpencodeStorage()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function toggleProject(directory: string) {
  const i = collapsed.value.indexOf(directory)
  if (i >= 0) collapsed.value.splice(i, 1)
  else collapsed.value.push(directory)
}

function isCollapsed(directory: string): boolean {
  return collapsed.value.includes(directory)
}

function latestUpdated(project: OpencodeStorageProject): string {
  let latest = ''
  for (const s of project.sessions) {
    if (s.updatedAt > latest) latest = s.updatedAt
  }
  return latest
}

function openPreview(s: OpencodeStorageSession) {
  previewSession.value = s
}

function openFull() {
  if (!previewSession.value) return
  emit('open-session', previewSession.value.id, previewSession.value.title)
}

defineExpose({ reload: load })
onMounted(() => {
  void load()
})
</script>

<template>
  <div class="opencode-storage">
    <div v-if="loading" class="status">
      <Spinner size="md" />
      <Text type="supporting" size="sm">正在统计 opencode 存储…</Text>
    </div>
    <div v-else-if="error && !summary" class="status">
      <EmptyState title="opencode 存储读取失败" :description="error" is-compact>
        <template #actions>
          <Button variant="secondary" size="sm" label="重试" @click="load" />
        </template>
      </EmptyState>
    </div>

    <template v-else-if="summary">
      <div class="summary-grid">
        <Card :padding="3" class="summary-card">
          <span class="card-label">会话内容</span>
          <b class="card-value">{{ formatBytes(summary.contentBytes) }}</b>
          <span class="card-note">
            {{ summary.sessionCount }} 个会话 · {{ summary.messageCount }} 条消息
          </span>
        </Card>
        <Card :padding="3" class="summary-card">
          <span class="card-label">数据库</span>
          <b class="card-value">{{ formatBytes(dbTotal) }}</b>
          <span class="card-note" :title="summary.dbPath">{{ summary.dbPath }}</span>
        </Card>
        <Card :padding="3" class="summary-card">
          <span class="card-label">快照</span>
          <b class="card-value">{{ formatBytes(summary.snapshotBytes) }}</b>
          <span class="card-note">文件回滚快照（snapshot/）</span>
        </Card>
        <Card :padding="3" class="summary-card">
          <span class="card-label">日志 / 缓存</span>
          <b class="card-value">{{ formatBytes(otherBytes) }}</b>
          <span class="card-note">log · shell · tool-output</span>
        </Card>
      </div>

      <div class="note-row">
        <Text type="supporting" size="sm">
          内容大小按消息与片段 JSON 字节估算（{{ summary.partCount }} 个片段）；
          数据库页开销、索引与 WAL 另计。opencode 页签只读，不会修改数据库。
        </Text>
      </div>
      <div v-if="error && summary" class="error-line">{{ error }}</div>

      <div class="body">
        <section class="projects" aria-label="按项目分组的 opencode 会话占用">
          <div v-for="project in summary.projects" :key="project.directory" class="project">
            <button class="project-head" @click="toggleProject(project.directory)">
              <span class="chevron" :class="{ collapsed: isCollapsed(project.directory) }">▾</span>
              <span class="project-name" :title="project.directory">{{ project.directory }}</span>
              <span class="project-meta mono">
                {{ formatBytes(project.sizeBytes) }} · {{ project.sessions.length }} 个
                <span class="project-active">· {{ formatRelative(latestUpdated(project)) }}</span>
              </span>
            </button>
            <div v-show="!isCollapsed(project.directory)" class="rows">
              <div class="row row-head">
                <span>会话</span>
                <span class="col-active">最后活跃</span>
                <span>大小</span>
                <span class="col-peek">预览</span>
              </div>
              <div
                v-for="s in project.sessions"
                :key="s.id"
                class="row"
                :class="{ active: previewSession?.id === s.id }"
                :title="`${s.id}\n点击预览会话内容 · 最后活跃：${s.updatedAt}`"
                @click="openPreview(s)"
              >
                <span class="name">
                  {{ s.title }}
                  <span v-if="s.nested" class="nested">子会话</span>
                  <span v-if="s.archived" class="archived">已归档</span>
                </span>
                <span class="active mono">{{ formatRelative(s.updatedAt) }}</span>
                <span class="size mono">{{ formatBytes(s.sizeBytes) }}</span>
                <button
                  type="button"
                  class="peek"
                  :aria-label="`预览 ${s.title}`"
                  @click.stop="openPreview(s)"
                >
                  查看
                </button>
              </div>
            </div>
          </div>
          <EmptyState
            v-if="summary.projects.length === 0"
            is-compact
            title="还没有 opencode 会话"
            description="产生会话后，这里会显示数据库与各会话的占用。"
          />
        </section>

        <aside class="top-sessions" aria-label="最大的 opencode 会话">
          <h2 class="aside-title">Top 大会话</h2>
          <div
            v-for="(s, i) in summary.topSessions"
            :key="s.id"
            class="top-row"
            role="button"
            tabindex="0"
            :title="`${s.id}\n点击预览会话内容`"
            @click="openPreview(s)"
            @keydown.enter="openPreview(s)"
            @keydown.space.prevent="openPreview(s)"
          >
            <span class="top-index mono">{{ i + 1 }}</span>
            <div class="top-main">
              <span class="top-name">{{ s.title }}</span>
              <span class="top-project">{{ s.directory }}</span>
              <span class="top-bar">
                <i :style="{ width: `${Math.max(3, (s.sizeBytes / topMax) * 100)}%` }" />
              </span>
            </div>
            <span class="top-size mono">{{ formatBytes(s.sizeBytes) }}</span>
          </div>
          <EmptyState v-if="summary.topSessions.length === 0" is-compact title="没有会话" />
        </aside>
      </div>
    </template>

    <SessionPreviewDrawer
      v-if="previewSession"
      source="opencode"
      :file="previewSession.id"
      :name="previewSession.title"
      :project="previewSession.directory"
      :size-bytes="previewSession.sizeBytes"
      :modified-at="previewSession.updatedAt"
      :nested="previewSession.nested"
      @close="previewSession = null"
      @open-full="openFull"
    />
  </div>
</template>

<style scoped>
.opencode-storage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.status {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--dim);
}
.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 14px;
  flex-shrink: 0;
}
.summary-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  background: linear-gradient(180deg, rgba(189, 147, 249, 0.06), transparent 55%), var(--surface) !important;
  box-shadow: inset 0 1px 0 rgba(248, 248, 242, 0.04);
}
.card-label {
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--faint);
}
.summary-card:nth-child(1) .card-value { color: var(--purple); }
.summary-card:nth-child(2) .card-value { color: var(--cyan); }
.summary-card:nth-child(3) .card-value { color: var(--orange); }
.summary-card:nth-child(4) .card-value { color: var(--pink); }
.card-value {
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 550;
  letter-spacing: -0.02em;
  color: var(--text);
}
.card-note {
  font-size: 10.5px;
  color: var(--dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.note-row {
  padding: 8px 0 0;
  flex-shrink: 0;
}
.error-line {
  color: var(--danger);
  font-size: 11.5px;
  padding-top: 6px;
}
.body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 12px;
  padding: 10px 0 18px;
}
.projects {
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
}
.project {
  border-bottom: 1px solid var(--line);
}
.project:last-child {
  border-bottom: none;
}
.project-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  background: var(--surface-2);
  border: none;
  border-radius: 0;
  text-align: left;
  color: var(--text-2);
}
.project-head:hover {
  background: var(--surface-3);
  color: var(--text);
}
.chevron {
  color: var(--faint);
  font-size: 10px;
  transition: transform 0.14s var(--ease);
}
.chevron.collapsed {
  transform: rotate(-90deg);
}
.project-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 550;
}
.project-meta {
  font-size: 10.5px;
  color: var(--faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px 76px 42px;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--line-soft);
  font-size: 11.5px;
  color: var(--text-2);
  cursor: pointer;
}
.row:hover {
  background: rgba(248, 248, 242, 0.03);
}
.row.active {
  background: rgba(255, 121, 198, 0.07);
  box-shadow: inset 2px 0 0 var(--accent-2);
}
.row-head {
  min-height: 26px;
  cursor: default;
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--faint);
  position: sticky;
  top: 36px;
  background: var(--surface);
  z-index: 1;
}
.row-head:hover {
  background: var(--surface);
}
.name {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nested,
.archived {
  margin-left: 6px;
  font-size: 9.5px;
  border-radius: 3px;
  padding: 0 4px;
  white-space: nowrap;
}
.nested {
  color: var(--accent);
  border: 1px solid var(--accent-line);
}
.archived {
  color: var(--warn);
  border: 1px solid rgba(241, 250, 140, 0.3);
}
.active,
.size {
  font-size: 10.5px;
  color: var(--faint);
  text-align: right;
  white-space: nowrap;
}
.size {
  color: var(--text-2);
}
.col-peek {
  text-align: right;
}
.peek {
  justify-self: end;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
  white-space: nowrap;
}
.peek:hover {
  color: var(--accent-2);
  text-decoration: underline;
}
.top-sessions {
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
  padding: 12px;
}
.aside-title {
  margin: 0 0 10px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--faint);
}
.top-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid var(--line-soft);
  cursor: pointer;
  border-radius: 4px;
}
.top-row:last-child {
  border-bottom: none;
}
.top-row:hover .top-name {
  color: var(--text);
}
.top-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.top-index {
  font-size: 10px;
  color: var(--faint);
  width: 14px;
  flex-shrink: 0;
  padding-top: 2px;
}
.top-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.top-name {
  font-size: 11px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.top-project {
  font-size: 9.5px;
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.top-bar {
  display: block;
  height: 4px;
  margin-top: 4px;
  background: var(--surface-3);
  border-radius: 3px;
  overflow: hidden;
}
.top-bar i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--cyan), var(--accent-2));
  opacity: 0.8;
  border-radius: 3px;
}
.top-size {
  font-size: 10px;
  color: var(--dim);
  flex-shrink: 0;
}

@media (max-width: 1100px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(260px, 1fr) auto;
    overflow-y: auto;
  }
  .top-sessions {
    max-height: 260px;
  }
}
@media (max-width: 700px) {
  .row {
    grid-template-columns: minmax(0, 1fr) 68px 42px;
  }
  .active,
  .row-head .col-active,
  .project-active {
    display: none;
  }
}
</style>

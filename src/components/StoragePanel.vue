<!-- 存储面板：pi 会话大小 / 活跃时间 / Top 大文件 / 归档旧会话 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Button } from '@astryx-vue/core/Button'
import { Badge } from '@astryx-vue/core/Badge'
import { Card } from '@astryx-vue/core/Card'
import { Selector } from '@astryx-vue/core/Selector'
import { Text } from '@astryx-vue/core/Text'
import { Spinner } from '@astryx-vue/core/Spinner'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { SegmentedControl, SegmentedControlItem } from '@astryx-vue/core/SegmentedControl'
import OpencodeStoragePanel from './OpencodeStoragePanel.vue'
import SessionPreviewDrawer from './SessionPreviewDrawer.vue'
import { archiveSessions, fetchStorage } from '../api'
import { formatBytes, formatRelative } from '../lib/format'
import type { ArchiveResult, StorageFile, StorageSummary } from '../types'

type StorageSource = 'pi' | 'opencode'

const props = defineProps<{ source: StorageSource }>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'archived', count: number): void
  (e: 'update:source', source: StorageSource): void
  (e: 'open-session', source: StorageSource, id: string, name: string): void
}>()

const storageSource = computed<StorageSource>(() => props.source)
const ocPanel = ref<InstanceType<typeof OpencodeStoragePanel> | null>(null)

const summary = ref<StorageSummary | null>(null)
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const selected = ref<string[]>([])
const collapsed = ref<string[]>([])
const days = ref(90)
const confirming = ref(false)
const result = ref<ArchiveResult | null>(null)
const previewFile = ref<StorageFile | null>(null)

const dayOptions = [
  { value: 30, label: '30 天' },
  { value: 60, label: '60 天' },
  { value: 90, label: '90 天' },
  { value: 180, label: '180 天' },
  { value: 365, label: '1 年' },
]

function onDaysChange(value: string | number | null) {
  if (typeof value === 'number') days.value = value
}

const allFiles = computed(() => summary.value?.projects.flatMap((p) => p.files) ?? [])
const oldFiles = computed(() => {
  const cutoff = Date.now() - days.value * 86_400_000
  return allFiles.value.filter((f) => new Date(f.modifiedAt).getTime() < cutoff)
})
const largeFiles = computed(() => allFiles.value.filter((f) => f.sizeBytes >= 50 * 1024 * 1024))
const selection = computed(() => new Set(selected.value))
const selectedFiles = computed(() => allFiles.value.filter((f) => selection.value.has(f.file)))
const selectedBytes = computed(() => selectedFiles.value.reduce((n, f) => n + f.sizeBytes, 0))
const topMax = computed(() => summary.value?.topFiles[0]?.sizeBytes ?? 1)

function isSelected(file: string): boolean {
  return selection.value.has(file)
}

function toggle(file: string) {
  const i = selected.value.indexOf(file)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(file)
  confirming.value = false
}

function selectOld() {
  selected.value = oldFiles.value.map((f) => f.file)
  confirming.value = false
}

function selectLarge() {
  selected.value = largeFiles.value.map((f) => f.file)
  confirming.value = false
}

function clearSelection() {
  selected.value = []
  confirming.value = false
}

function toggleProject(cwd: string) {
  const i = collapsed.value.indexOf(cwd)
  if (i >= 0) collapsed.value.splice(i, 1)
  else collapsed.value.push(cwd)
}

function isCollapsed(cwd: string): boolean {
  return collapsed.value.includes(cwd)
}

function onStorageSourceChange(...args: unknown[]) {
  const next = String(args[0])
  if (next !== 'pi' && next !== 'opencode') return
  if (next === storageSource.value) return
  previewFile.value = null
  emit('update:source', next)
}

function refreshActive() {
  if (storageSource.value === 'pi') void load()
  else ocPanel.value?.reload()
}

function openPreview(f: StorageFile) {
  previewFile.value = f
}

function closePreview() {
  previewFile.value = null
}

function openFull() {
  if (!previewFile.value) return
  emit('open-session', 'pi', previewFile.value.file, previewFile.value.name)
}

function onOpencodeOpen(id: string, name: string) {
  emit('open-session', 'opencode', id, name)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    summary.value = await fetchStorage()
    // 已归档的文件从选择中剔除
    const existing = new Set(allFiles.value.map((f) => f.file))
    selected.value = selected.value.filter((f) => existing.has(f))
    if (previewFile.value && !existing.has(previewFile.value.file)) closePreview()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function archive() {
  if (!confirming.value) {
    confirming.value = true
    return
  }
  if (selected.value.length === 0) return
  busy.value = true
  error.value = ''
  try {
    const files = [...selected.value]
    result.value = await archiveSessions(files)
    selected.value = []
    confirming.value = false
    await load()
    closePreview()
    if (result.value.archived > 0) emit('archived', result.value.archived)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="storage">
    <header class="storage-head">
      <div>
        <div class="storage-title-row">
          <h1 class="title">存储</h1>
          <SegmentedControl
            class="storage-source"
            :model-value="storageSource"
            label="存储数据源"
            size="sm"
            @update:model-value="onStorageSourceChange"
          >
            <SegmentedControlItem value="pi" label="pi" />
            <SegmentedControlItem value="opencode" label="opencode" />
          </SegmentedControl>
        </div>
        <p v-if="storageSource === 'pi'" class="sub">
          pi 会话按项目统计；点击任意会话可先预览内容，再决定是否归档。归档是<strong>移动到归档目录</strong>，不删除。
          最近 10 分钟仍活跃的文件会被跳过。
        </p>
        <p v-else class="sub">
          opencode 会话按项目统计；内容大小按消息与片段 JSON 字节估算，数据库页开销、快照与日志另计。
          当前为<strong>只读统计与预览</strong>，不会修改数据库。
        </p>
      </div>
      <div class="head-actions">
        <Button variant="ghost" size="sm" label="刷新" @click="refreshActive" />
        <Button variant="ghost" size="sm" label="返回会话" @click="emit('close')" />
      </div>
    </header>

    <template v-if="storageSource === 'pi'">
    <div v-if="loading" class="status">
      <Spinner size="md" />
      <Text type="supporting" size="sm">正在扫描会话文件…</Text>
    </div>
    <div v-else-if="error && !summary" class="status">
      <EmptyState title="存储信息读取失败" :description="error" is-compact>
        <template #actions>
          <Button variant="secondary" size="sm" label="重试" @click="load" />
        </template>
      </EmptyState>
    </div>

    <template v-else-if="summary">
      <div class="summary-grid">
        <Card :padding="3" class="summary-card">
          <span class="card-label">pi 会话</span>
          <b class="card-value">{{ formatBytes(summary.totalBytes) }}</b>
          <span class="card-note">{{ summary.fileCount }} 个文件</span>
        </Card>
        <Card :padding="3" class="summary-card">
          <span class="card-label">归档区</span>
          <b class="card-value">{{ formatBytes(summary.archiveBytes) }}</b>
          <span class="card-note" :title="summary.archiveDir">
            {{ summary.archiveFileCount }} 个文件 · {{ summary.archiveDir }}
          </span>
        </Card>
        <Card :padding="3" class="summary-card">
          <span class="card-label">最大单文件</span>
          <b class="card-value">{{ formatBytes(summary.topFiles[0]?.sizeBytes) }}</b>
          <span class="card-note" :title="summary.topFiles[0]?.name">
            {{ summary.topFiles[0]?.name ?? '—' }}
          </span>
        </Card>
      </div>

      <div class="toolbar">
        <span class="threshold-label">选择超过</span>
        <div class="day-selector">
          <Selector
            :model-value="days"
            :options="dayOptions"
            size="sm"
            variant="input"
            label="归档时间阈值"
            is-label-hidden
            @update:model-value="onDaysChange"
          />
        </div>
        <span class="threshold-label">的会话</span>
        <Button
          variant="secondary"
          size="sm"
          :label="`选择旧会话（${oldFiles.length}）`"
          :is-disabled="oldFiles.length === 0"
          @click="selectOld"
        />
        <Button
          variant="ghost"
          size="sm"
          :label="`选择 ≥50 MB（${largeFiles.length}）`"
          :is-disabled="largeFiles.length === 0"
          @click="selectLarge"
        />
        <Button
          v-if="selected.length"
          variant="ghost"
          size="sm"
          label="清空选择"
          @click="clearSelection"
        />
        <div class="spacer" />
        <Text type="supporting" size="sm">
          {{ selected.length }} 个已选 · {{ formatBytes(selectedBytes) }}
        </Text>
        <template v-if="confirming">
          <Badge variant="warning" :label="`确认移动 ${selected.length} 个文件`" />
          <Button
            variant="primary"
            size="sm"
            :is-loading="busy"
            label="确认归档"
            @click="archive"
          />
          <Button variant="ghost" size="sm" label="取消" @click="confirming = false" />
        </template>
        <Button
          v-else
          variant="secondary"
          size="sm"
          :label="`归档选中（${selected.length}）`"
          :is-disabled="selected.length === 0"
          @click="archive"
        />
      </div>

      <div v-if="result" class="result">
        <Badge variant="success" :label="`已归档 ${result.archived} 个文件`" />
        <Text type="supporting" size="sm">
          {{ formatBytes(result.bytes) }} → {{ result.archiveDir }}
        </Text>
        <Badge v-if="result.errors.length" variant="warning" :label="`${result.errors.length} 个跳过`" />
        <Button variant="ghost" size="sm" label="关闭提示" @click="result = null" />
      </div>
      <details v-if="result?.errors.length" class="error-details">
        <summary>{{ result.errors.length }} 个文件未归档（查看原因）</summary>
        <ul>
          <li v-for="msg in result.errors" :key="msg">{{ msg }}</li>
        </ul>
      </details>
      <div v-if="error && summary" class="error-line">{{ error }}</div>

      <div class="body">
        <section class="projects" aria-label="按项目分组的会话">
          <div v-for="project in summary.projects" :key="project.cwd" class="project">
            <button class="project-head" @click="toggleProject(project.cwd)">
              <span class="chevron" :class="{ collapsed: isCollapsed(project.cwd) }">▾</span>
              <span class="project-name" :title="project.cwd">{{ project.cwd }}</span>
              <span class="project-meta mono">
                {{ formatBytes(project.sizeBytes) }} · {{ project.files.length }} 个
                <span v-if="project.files[0]" class="project-active">· {{ formatRelative(project.files[0].modifiedAt) }}</span>
              </span>
            </button>
            <div v-show="!isCollapsed(project.cwd)" class="rows">
              <div class="row row-head">
                <span class="check" />
                <span>会话</span>
                <span class="col-active">最后活跃</span>
                <span>大小</span>
                <span class="col-peek">预览</span>
              </div>
              <div
                v-for="f in project.files"
                :key="f.file"
                class="row"
                :class="{ selected: isSelected(f.file), active: previewFile?.file === f.file }"
                :title="`${f.file}\n点击查看会话内容 · 最后活跃：${f.modifiedAt}`"
                @click="openPreview(f)"
              >
                <input
                  type="checkbox"
                  class="check"
                  :checked="isSelected(f.file)"
                  :aria-label="`选择 ${f.name}`"
                  @click.stop
                  @change="toggle(f.file)"
                />
                <span class="name">
                  {{ f.name }}
                  <span v-if="f.nested" class="nested">子会话</span>
                </span>
                <span class="active mono">{{ formatRelative(f.modifiedAt) }}</span>
                <span class="size mono">{{ formatBytes(f.sizeBytes) }}</span>
                <button
                  type="button"
                  class="peek"
                  :aria-label="`预览 ${f.name}`"
                  @click.stop="openPreview(f)"
                >
                  查看
                </button>
              </div>
            </div>
          </div>
          <EmptyState
            v-if="summary.projects.length === 0"
            is-compact
            title="还没有 pi 会话"
            description="产生会话后，这里会显示文件大小与活跃时间。"
          />
        </section>

        <aside class="top-files" aria-label="最大的会话文件">
          <h2 class="aside-title">Top 大文件</h2>
          <div
            v-for="(f, i) in summary.topFiles"
            :key="f.file"
            class="top-row"
            role="button"
            tabindex="0"
            :title="`${f.file}\n点击预览会话内容`"
            @click="openPreview(f)"
            @keydown.enter="openPreview(f)"
            @keydown.space.prevent="openPreview(f)"
          >
            <span class="top-index mono">{{ i + 1 }}</span>
            <div class="top-main">
              <span class="top-name">{{ f.name }}</span>
              <span class="top-project">{{ f.project }}</span>
              <span class="top-bar">
                <i :style="{ width: `${Math.max(3, (f.sizeBytes / topMax) * 100)}%` }" />
              </span>
            </div>
            <span class="top-size mono">{{ formatBytes(f.sizeBytes) }}</span>
          </div>
          <EmptyState
            v-if="summary.topFiles.length === 0"
            is-compact
            title="没有会话文件"
          />
        </aside>
      </div>
    </template>

    </template>

    <OpencodeStoragePanel v-else ref="ocPanel" @open-session="onOpencodeOpen" />

    <SessionPreviewDrawer
      v-if="previewFile"
      source="pi"
      :file="previewFile.file"
      :name="previewFile.name"
      :project="previewFile.project"
      :size-bytes="previewFile.sizeBytes"
      :modified-at="previewFile.modifiedAt"
      :nested="previewFile.nested"
      :selected="isSelected(previewFile.file)"
      can-select
      @close="closePreview"
      @toggle-select="toggle(previewFile.file)"
      @open-full="openFull"
    />
  </div>
</template>

<style scoped>
.storage {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 18px 26px 0;
}
.storage-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}
.storage-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.storage-source {
  margin-left: 2px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.015em;
}
.sub {
  margin: 5px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--dim);
  max-width: 640px;
}
.sub strong {
  color: var(--text-2);
  font-weight: 550;
}
.head-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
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
  grid-template-columns: repeat(3, minmax(0, 1fr));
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
.summary-card:nth-child(2) .card-value { color: var(--pink); }
.summary-card:nth-child(3) .card-value { color: var(--orange); }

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

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 12px 0 10px;
  flex-shrink: 0;
}
.threshold-label {
  font-size: 11.5px;
  color: var(--dim);
  white-space: nowrap;
}
.day-selector {
  width: 110px;
}
.spacer {
  flex: 1;
}

.result {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0 10px;
  flex-wrap: wrap;
}
.error-line {
  color: var(--danger);
  font-size: 11.5px;
  padding-bottom: 8px;
}
.error-details {
  font-size: 11px;
  color: var(--dim);
  padding-bottom: 8px;
}
.error-details summary {
  cursor: pointer;
  color: var(--warn);
}
.error-details ul {
  margin: 6px 0 0;
  padding-left: 18px;
  max-height: 120px;
  overflow-y: auto;
}
.error-details li {
  margin: 2px 0;
  overflow-wrap: anywhere;
}

.body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 12px;
  padding-bottom: 18px;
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
  grid-template-columns: 24px minmax(0, 1fr) 92px 76px 42px;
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
.row.selected {
  background: var(--accent-soft);
}
.row.active {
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
.check {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
}
.row-head .check {
  visibility: hidden;
}
.name {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nested {
  margin-left: 6px;
  font-size: 9.5px;
  color: var(--accent);
  border: 1px solid var(--accent-line);
  border-radius: 3px;
  padding: 0 4px;
  white-space: nowrap;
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

.top-files {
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
.top-row:hover .top-name {
  color: var(--text);
}
.top-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.top-row:last-child {
  border-bottom: none;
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
  background: linear-gradient(90deg, var(--accent), var(--accent-2));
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
  .top-files {
    max-height: 260px;
  }
}
@media (max-width: 700px) {
  .storage {
    padding: 14px 16px 0;
  }
  .row {
    grid-template-columns: 22px minmax(0, 1fr) 68px 42px;
  }
  .active,
  .row-head .col-active,
  .project-active {
    display: none;
  }
  .toolbar {
    gap: 6px;
  }
}
</style>
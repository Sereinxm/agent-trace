<!-- 存储面板：pi 会话大小 / 活跃时间 / Top 大文件 / 归档旧会话 -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Button } from '@astryx-vue/core/Button'
import { Badge } from '@astryx-vue/core/Badge'
import { Card } from '@astryx-vue/core/Card'
import { Selector } from '@astryx-vue/core/Selector'
import { Text } from '@astryx-vue/core/Text'
import { Spinner } from '@astryx-vue/core/Spinner'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { IconButton } from '@astryx-vue/core/IconButton'
import { archiveSessions, fetchSessionPreview, fetchStorage } from '../api'
import { formatBytes, formatRelative, formatTime } from '../lib/format'
import type {
  ArchiveResult,
  SessionPreview,
  SessionPreviewRole,
  StorageFile,
  StorageSummary,
} from '../types'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'archived', count: number): void
  (e: 'open-session', file: string, name: string): void
}>()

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
const preview = ref<SessionPreview | null>(null)
const previewLoading = ref(false)
const previewError = ref('')
let previewSeq = 0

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

const PREVIEW_ROLE_LABELS: Record<SessionPreviewRole, string> = {
  user: '用户',
  assistant: '助手',
  thinking: '思考',
  tool: '工具调用',
  toolResult: '工具结果',
  system: '系统',
  context: '上下文',
  compaction: '压缩摘要',
}

function previewRoleLabel(role: SessionPreviewRole): string {
  return PREVIEW_ROLE_LABELS[role] ?? role
}

async function openPreview(f: StorageFile) {
  previewFile.value = f
  preview.value = null
  previewError.value = ''
  previewLoading.value = true
  const seq = ++previewSeq
  try {
    const data = await fetchSessionPreview(f.file)
    if (seq !== previewSeq) return
    preview.value = data
  } catch (e) {
    if (seq !== previewSeq) return
    previewError.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (seq === previewSeq) previewLoading.value = false
  }
}

function closePreview() {
  previewSeq += 1
  previewFile.value = null
  preview.value = null
  previewError.value = ''
  previewLoading.value = false
}

function togglePreviewSelection() {
  if (previewFile.value) toggle(previewFile.value.file)
}

function openFull() {
  if (!previewFile.value) return
  emit('open-session', previewFile.value.file, previewFile.value.name)
}

function onPreviewKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && previewFile.value) closePreview()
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
  window.addEventListener('keydown', onPreviewKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onPreviewKey))
</script>

<template>
  <div class="storage">
    <header class="storage-head">
      <div>
        <h1 class="title">存储</h1>
        <p class="sub">
          pi 会话按项目统计；点击任意会话可先预览内容，再决定是否归档。归档是<strong>移动到归档目录</strong>，不删除。
          最近 10 分钟仍活跃的文件会被跳过。
        </p>
      </div>
      <div class="head-actions">
        <Button variant="ghost" size="sm" label="刷新" @click="load" />
        <Button variant="ghost" size="sm" label="返回会话" @click="emit('close')" />
      </div>
    </header>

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
        <Card :padding="3" class="summary-card">
          <span class="card-label">opencode DB</span>
          <b class="card-value">{{ summary.opencodeDbBytes ? formatBytes(summary.opencodeDbBytes) : '—' }}</b>
          <span class="card-note">只读参考，不参与归档</span>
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

    <div v-if="previewFile" class="preview-scrim" aria-hidden="true" @click="closePreview" />
    <aside
      v-if="previewFile"
      class="preview-panel"
      role="dialog"
      aria-modal="true"
      :aria-label="`会话预览：${previewFile.name}`"
    >
      <header class="preview-head">
        <div class="preview-heading">
          <span class="preview-kicker">会话预览</span>
          <h2 class="preview-title" :title="previewFile.name">{{ previewFile.name }}</h2>
          <p class="preview-sub" :title="previewFile.file">
            {{ previewFile.project }} · {{ formatBytes(previewFile.sizeBytes) }} · 最后活跃
            {{ formatRelative(previewFile.modifiedAt) }}
          </p>
        </div>
        <IconButton label="关闭预览" tooltip="关闭预览" size="sm" variant="ghost" @click="closePreview">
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
        <span v-if="previewFile.nested" class="nested">子会话</span>
        <span v-if="preview?.header?.timestamp" class="preview-meta-item">
          开始 {{ formatTime(preview.header.timestamp) }}
        </span>
        <span v-if="preview?.truncated" class="preview-meta-item">
          读取 {{ formatBytes(preview.bytesRead) }} / {{ formatBytes(previewFile.sizeBytes) }}
        </span>
        <Badge v-if="preview?.truncated" variant="warning" label="仅预览开头" />
      </div>

      <div class="preview-body">
        <div v-if="previewLoading" class="preview-status">
          <Spinner size="sm" />
          <Text type="supporting" size="sm">正在读取会话开头…</Text>
        </div>
        <div v-else-if="previewError" class="preview-status preview-error">
          <Text type="supporting" size="sm">{{ previewError }}</Text>
          <Button variant="secondary" size="sm" label="重试" @click="openPreview(previewFile)" />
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
                <span class="preview-role">{{ previewRoleLabel(item.role) }}</span>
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
          <p v-if="preview.truncated" class="preview-note">
            这里只读取了文件开头 {{ formatBytes(preview.bytesRead) }}（文件共
            {{ formatBytes(previewFile.sizeBytes) }}），完整内容请打开时间轴。
          </p>
          <p v-else class="preview-note">显示会话开头的 {{ preview.items.length }} 条内容。</p>
        </template>
      </div>

      <footer class="preview-foot">
        <p class="preview-tip">归档会把此文件<strong>移动到归档目录</strong>，不会删除。</p>
        <div class="preview-actions">
          <Button
            variant="secondary"
            size="sm"
            :label="isSelected(previewFile.file) ? '取消选择' : '选择此会话'"
            @click="togglePreviewSelection"
          />
          <Button variant="primary" size="sm" label="打开完整时间轴" @click="openFull" />
        </div>
      </footer>
    </aside>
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
.summary-card:nth-child(2) .card-value { color: var(--pink); }
.summary-card:nth-child(3) .card-value { color: var(--orange); }
.summary-card:nth-child(4) .card-value { color: var(--cyan); }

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


/* ---------------- 会话预览抽屉 ---------------- */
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
  .preview-panel {
    width: 100%;
    border-left: none;
  }
}
</style>
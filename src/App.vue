<!-- 应用骨架：Theme provider + 顶栏 + 可收起的会话侧栏 + 全高舞台区 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Theme, neutralTheme } from '@astryx-vue/core/Theme'
import { SegmentedControl, SegmentedControlItem } from '@astryx-vue/core/SegmentedControl'
import { TabList, Tab } from '@astryx-vue/core/TabList'
import { IconButton } from '@astryx-vue/core/IconButton'
import { Button } from '@astryx-vue/core/Button'
import { EmptyState } from '@astryx-vue/core/EmptyState'
import { Kbd } from '@astryx-vue/core/Kbd'
import SessionList from './components/SessionList.vue'
import SessionDetail from './components/SessionDetail.vue'
import TrajectoryView from './components/TrajectoryView.vue'
import StoragePanel from './components/StoragePanel.vue'
import {
  fetchOpencodeSessions,
  fetchOpencodeTrajectory,
  fetchPiTrajectory,
  fetchPiTrajectoryById,
  fetchSessionDetail,
  fetchSessions,
} from './api'
import { formatCompact } from './lib/format'
import type {
  ProjectGroup,
  SessionDetail as SessionDetailData,
  SessionSummary,
  TrajectoryView as TrajectoryViewData,
} from './types'

/** 数据源：pi 的 JSONL 会话文件 / opencode 的 SQLite 数据库 */
type Source = 'pi' | 'opencode'
const source = ref<Source>('pi')

const piGroups = ref<ProjectGroup[]>([])
const ocGroups = ref<ProjectGroup[]>([])
const ocLoaded = ref(false)
const groups = computed(() => (source.value === 'pi' ? piGroups.value : ocGroups.value))

const loading = ref(false)
const error = ref('')

const selected = ref<SessionSummary | null>(null)
const detail = ref<SessionDetailData | null>(null)
const ocDetail = ref<TrajectoryViewData | null>(null)
const detailLoading = ref(false)

type PiTab = 'timeline' | 'trajectory'
const piTab = ref<PiTab>('timeline')
const piTrajectory = ref<TrajectoryViewData | null>(null)
const piTrajLoading = ref(false)
const piTrail = ref<TrajectoryViewData[]>([])
const ocTrail = ref<TrajectoryViewData[]>([])

const sidebarOpen = ref(true)
const storageOpen = ref(false)
let narrow = false

const totalProjects = computed(() => groups.value.length)
const totalSessions = computed(() => groups.value.reduce((n, g) => n + g.sessions.length, 0))
const totalTokens = computed(() =>
  groups.value.reduce((n, g) => n + g.sessions.reduce((m, s) => m + s.totalTokens, 0), 0),
)

async function loadList() {
  loading.value = true
  error.value = ''
  try {
    if (source.value === 'pi') {
      piGroups.value = await fetchSessions()
    } else {
      ocGroups.value = await fetchOpencodeSessions()
      ocLoaded.value = true
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function switchSource(next: Source) {
  if (next === source.value) return
  source.value = next
  selected.value = null
  detail.value = null
  ocDetail.value = null
  ocTrail.value = []
  piTab.value = 'timeline'
  piTrajectory.value = null
  piTrail.value = []
  error.value = ''
  if (next === 'opencode' && !ocLoaded.value) return loadList()
  if (next === 'pi' && piGroups.value.length === 0) return loadList()
}

function onSourceChange(...args: unknown[]) {
  switchSource(String(args[0]) as Source)
}

function onPiTabChange(...args: unknown[]) {
  void selectPiTab(String(args[0]) as PiTab)
}

function summaryOf(view: TrajectoryViewData): SessionSummary {
  return {
    file: view.id,
    id: view.id,
    name: view.title,
    startedAt: view.startedAt,
    messageCount: view.stats.records,
    toolCalls: view.stats.tools,
    totalTokens: view.stats.input + view.stats.output + view.stats.cacheRead,
    totalCost: view.stats.cost,
    models: view.stats.models,
    durationMs: view.stats.durationMs,
  }
}

async function openSession(s: SessionSummary) {
  storageOpen.value = false
  selected.value = s
  detail.value = null
  ocDetail.value = null
  ocTrail.value = []
  piTab.value = 'timeline'
  piTrajectory.value = null
  piTrail.value = []
  detailLoading.value = true
  error.value = ''
  try {
    if (source.value === 'pi') {
      detail.value = await fetchSessionDetail(s.file)
    } else {
      ocDetail.value = await fetchOpencodeTrajectory(s.file)
      ocTrail.value = [ocDetail.value]
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    detailLoading.value = false
  }
  if (narrow) sidebarOpen.value = false
}

async function selectPiTab(tab: PiTab) {
  piTab.value = tab
  if (tab !== 'trajectory' || !selected.value || source.value !== 'pi') return
  if (piTrajectory.value) return
  piTrajLoading.value = true
  error.value = ''
  try {
    piTrajectory.value = await fetchPiTrajectory(selected.value.file)
    piTrail.value = [piTrajectory.value]
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    piTrajLoading.value = false
  }
}

async function openChildSession(sessionId: string) {
  if (source.value !== 'opencode') return
  const index = ocTrail.value.findIndex((view) => view.id === sessionId)
  if (index >= 0) {
    ocTrail.value = ocTrail.value.slice(0, index + 1)
    ocDetail.value = ocTrail.value[index]
    selected.value = summaryOf(ocDetail.value)
    return
  }
  detailLoading.value = true
  error.value = ''
  try {
    const child = await fetchOpencodeTrajectory(sessionId)
    ocTrail.value = [...ocTrail.value, child]
    ocDetail.value = child
    selected.value = summaryOf(child)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    detailLoading.value = false
  }
}

async function openParentSession(sessionId: string) {
  const index = ocTrail.value.findIndex((view) => view.id === sessionId)
  if (index >= 0) {
    ocTrail.value = ocTrail.value.slice(0, index + 1)
    ocDetail.value = ocTrail.value[index]
    selected.value = summaryOf(ocDetail.value)
    return
  }
  // 从侧栏直接打开子会话时没有 trail，需要按 parent id 拉取父会话
  detailLoading.value = true
  error.value = ''
  try {
    const parent = await fetchOpencodeTrajectory(sessionId)
    ocTrail.value = [parent]
    ocDetail.value = parent
    selected.value = summaryOf(parent)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    detailLoading.value = false
  }
}

async function openPiChildSession(sessionId: string) {
  if (source.value !== 'pi') return
  const existing = piTrail.value.findIndex((view) => view.id === sessionId)
  try {
    const child = existing >= 0 ? piTrail.value[existing] : await fetchPiTrajectoryById(sessionId)
    piTrail.value = existing >= 0 ? piTrail.value.slice(0, existing + 1) : [...piTrail.value, child]
    piTrajectory.value = child
    selected.value = summaryOf(child)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}

async function openStorageSession(
  sourceKind: 'pi' | 'opencode',
  file: string,
  name: string,
) {
  if (sourceKind === 'pi') {
    if (source.value !== 'pi') await switchSource('pi')
    let summary = piGroups.value.flatMap((g) => g.sessions).find((s) => s.file === file)
    if (!summary) {
      await loadList()
      summary = piGroups.value.flatMap((g) => g.sessions).find((s) => s.file === file)
    }
    const target: SessionSummary = summary ?? {
      file,
      id: file,
      name: name || file.split('/').pop() || '会话',
      startedAt: '',
      messageCount: 0,
      toolCalls: 0,
      totalTokens: 0,
      totalCost: 0,
      models: [],
      durationMs: 0,
    }
    await openSession(target)
    return
  }

  if (source.value !== 'opencode') await switchSource('opencode')
  let summary = ocGroups.value.flatMap((g) => g.sessions).find((s) => s.file === file)
  if (!summary) {
    await loadList()
    summary = ocGroups.value.flatMap((g) => g.sessions).find((s) => s.file === file)
  }
  const target: SessionSummary = summary ?? {
    file,
    id: file,
    name: name || file,
    startedAt: '',
    messageCount: 0,
    toolCalls: 0,
    totalTokens: 0,
    totalCost: 0,
    models: [],
    durationMs: 0,
  }
  await openSession(target)
}

async function onSessionsArchived() {
  if (source.value !== 'pi') {
    // 下次切回 pi 时重新扫描，避免展示已归档的会话
    piGroups.value = []
    return
  }
  selected.value = null
  detail.value = null
  piTab.value = 'timeline'
  piTrajectory.value = null
  piTrail.value = []
  await loadList()
}

function syncViewport() {
  const isNarrow = window.innerWidth < 980
  if (isNarrow !== narrow) {
    narrow = isNarrow
    sidebarOpen.value = !isNarrow
  }
}

onMounted(() => {
  loadList()
  syncViewport()
  window.addEventListener('resize', syncViewport)
})
onUnmounted(() => window.removeEventListener('resize', syncViewport))
</script>

<template>
  <Theme :theme="neutralTheme" mode="dark" class="theme-root">
    <div class="app">
      <header class="topbar">
        <IconButton
          class="nav-toggle"
          :label="sidebarOpen ? '收起会话列表' : '展开会话列表'"
          :tooltip="sidebarOpen ? '收起会话列表' : '展开会话列表'"
          size="sm"
          variant="ghost"
          @click="sidebarOpen = !sidebarOpen"
        >
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
            <rect x="1.8" y="2.2" width="11.4" height="10.6" rx="1.6" stroke="currentColor" stroke-width="1.1" />
            <path d="M5.7 2.2v10.6" stroke="currentColor" stroke-width="1.1" />
            <path d="M8.7 5h2.2M8.7 7.5h2.2" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
          </svg>
        </IconButton>

        <div class="brand">
          <div class="brand-text">
            <span class="brand-name">AgentTrace</span>
            <span class="brand-sub">agent trajectories</span>
          </div>
        </div>

        <SegmentedControl
          class="source-switch"
          :model-value="source"
          label="数据源"
          size="sm"
          @update:model-value="onSourceChange"
        >
          <SegmentedControlItem value="pi" label="pi" />
          <SegmentedControlItem value="opencode" label="opencode" />
        </SegmentedControl>

        <div class="topbar-right">
          <div class="topbar-meta">
            <span><b>{{ totalProjects }}</b> 项目</span>
            <span class="sep" />
            <span><b>{{ totalSessions }}</b> 会话</span>
            <span class="sep" />
            <span class="mono">{{ formatCompact(totalTokens) }} tok</span>
          </div>
          <Button
            class="storage-button"
            :variant="storageOpen ? 'secondary' : 'ghost'"
            size="sm"
            label="存储"
            tooltip="存储与归档"
            @click="storageOpen = !storageOpen"
          >
            <template #icon>
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <ellipse cx="7" cy="3.2" rx="4.4" ry="1.8" stroke="currentColor" stroke-width="1.1" />
                <path d="M2.6 3.2v3.6c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8V3.2M2.6 6.8v3.6c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8V6.8" stroke="currentColor" stroke-width="1.1" />
              </svg>
            </template>
          </Button>
        </div>
      </header>

      <div class="shell" :class="{ 'sidebar-closed': !sidebarOpen }">
        <aside class="sidebar" :aria-hidden="!sidebarOpen">
          <SessionList
            :groups="groups"
            :selected="selected"
            :loading="loading"
            :error="error"
            @select="openSession"
            @retry="loadList"
          />
        </aside>

        <main class="stage">
          <StoragePanel
            v-if="storageOpen"
            class="stage-fill"
            :source="source"
            @close="storageOpen = false"
            @archived="onSessionsArchived"
            @open-session="openStorageSession"
          />
          <template v-else-if="selected && source === 'pi'">
            <div class="stage-tabs">
              <TabList :value="piTab" size="sm" @update:value="onPiTabChange">
                <Tab value="timeline" label="时间轴" />
                <Tab value="trajectory" label="轨迹" />
              </TabList>
            </div>
            <div v-if="piTab === 'timeline'" class="stage-scroll">
              <SessionDetail :summary="selected" :detail="detail" :loading="detailLoading" />
            </div>
            <TrajectoryView
              v-else
              class="stage-fill"
              :view="piTrajectory"
              :loading="piTrajLoading || detailLoading"
              @open-child="openPiChildSession"
              @open-parent="openPiChildSession"
            />
          </template>

          <TrajectoryView
            v-else-if="selected && source === 'opencode'"
            class="stage-fill"
            :view="ocDetail"
            :loading="detailLoading"
            @open-child="openChildSession"
            @open-parent="openParentSession"
          />

          <div v-else class="stage-empty">
            <EmptyState
              title="选择一个会话开始查看"
              :description="
                source === 'pi'
                  ? '左侧列出本机 pi 会话：思考、工具调用、token 用量与耗时。选中后可在「时间轴」和「轨迹」之间切换。'
                  : '左侧列出 opencode 会话：按轮次的记录表、时间线概览，以及选中记录的用量与计时检查器。'
              "
            >
              <template #actions>
                <span class="empty-hint">
                  <span>按</span><Kbd keys="/" /><span>搜索会话</span>
                </span>
              </template>
            </EmptyState>
          </div>
        </main>

        <button
          v-if="sidebarOpen && narrow"
          class="scrim"
          aria-label="关闭会话列表"
          @click="sidebarOpen = false"
        />
      </div>
    </div>
  </Theme>
</template>

<style scoped>
.theme-root {
  display: block;
  height: 100%;
}

.app {
  display: grid;
  grid-template-rows: var(--topbar-h) minmax(0, 1fr);
  height: 100dvh;
  overflow: hidden;
}

/* ---------------- 顶栏 ---------------- */
.topbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px 0 10px;
  background: linear-gradient(180deg, var(--panel-top) 0%, var(--bg-elev) 100%);
  border-bottom: 1px solid var(--line);
  box-shadow: inset 0 1px 0 rgba(248, 248, 242, 0.04);
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.brand-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.brand-name {
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: var(--text);
}
.brand-sub {
  font-size: 11px;
  color: var(--faint);
  letter-spacing: 0.02em;
}
.source-switch {
  margin-left: 10px;
}
.storage-button {
  flex-shrink: 0;
}
.topbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.topbar-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11.5px;
  color: var(--dim);
  white-space: nowrap;
}
.topbar-meta b {
  color: var(--text-2);
  font-weight: 550;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.topbar-meta .sep {
  width: 1px;
  height: 11px;
  background: var(--line-strong);
}
.topbar-meta .mono {
  font-size: 11px;
  color: var(--dim);
}

/* ---------------- 外壳 ---------------- */
.shell {
  display: grid;
  grid-template-columns: var(--sidebar-w) minmax(0, 1fr);
  min-height: 0;
  transition: grid-template-columns 0.18s var(--ease);
}
.shell.sidebar-closed {
  grid-template-columns: 0 minmax(0, 1fr);
}
.sidebar {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid var(--line);
  background: linear-gradient(180deg, var(--panel-top) 0%, var(--bg-elev) 40%);
  display: flex;
  flex-direction: column;
}
.shell.sidebar-closed .sidebar {
  border-right-color: transparent;
}

.stage {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  position: relative;
}
.stage-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.stage-fill {
  flex: 1;
  min-height: 0;
}
.stage-tabs {
  display: flex;
  align-items: center;
  padding: 0 22px;
  height: 44px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
}
.stage-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.empty-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--faint);
}

.scrim {
  position: fixed;
  inset: var(--topbar-h) 0 0 0;
  z-index: 20;
  background: rgba(0, 0, 0, 0.45);
  border: none;
  border-radius: 0;
  width: auto;
  height: auto;
  padding: 0;
}
.scrim:hover {
  background: rgba(0, 0, 0, 0.45);
}

@media (max-width: 980px) {
  .shell,
  .shell.sidebar-closed {
    grid-template-columns: minmax(0, 1fr);
  }
  .sidebar {
    position: fixed;
    top: var(--topbar-h);
    bottom: 0;
    left: 0;
    z-index: 30;
    width: min(88vw, 330px);
    display: flex;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    transform: translateX(-100%);
    transition: transform 0.18s var(--ease);
    border-right: 1px solid var(--line);
  }
  .shell:not(.sidebar-closed) .sidebar {
    transform: none;
    border-right-color: var(--line);
  }
  .topbar-meta {
    display: none;
  }
}

@media (max-width: 640px) {
  .brand-sub {
    display: none;
  }
  .topbar {
    gap: 8px;
  }
  .source-switch {
    margin-left: 0;
  }
}
</style>
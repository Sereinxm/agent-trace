<!-- pi 会话时间轴视图：元信息 + 统计 + 过滤 + 条目流 -->
<script setup lang="ts">
import { computed, provide, ref } from 'vue'
import { TextInput } from '@astryx-vue/core/TextInput'
import { Button } from '@astryx-vue/core/Button'
import { Badge } from '@astryx-vue/core/Badge'
import { Spinner } from '@astryx-vue/core/Spinner'
import { Text } from '@astryx-vue/core/Text'
import { CheckboxInput } from '@astryx-vue/core/CheckboxInput'
import EntryNode from './EntryNode.vue'
import StatsBar from './StatsBar.vue'
import { formatDuration, formatTime } from '../lib/format'
import type { SessionDetail, SessionEntry, SessionSummary } from '../types'

const props = defineProps<{
  summary: SessionSummary
  detail: SessionDetail | null
  loading: boolean
}>()

const query = ref('')
const activeOnly = ref(true)
const expandThinking = ref(false)
provide('expandThinking', expandThinking)

const activeSet = computed(() => new Set(props.detail?.activePathIds ?? []))

const visibleEntries = computed<SessionEntry[]>(() => {
  if (!props.detail) return []
  const q = query.value.trim().toLowerCase()
  return props.detail.entries.filter((e) => {
    if (activeOnly.value && !activeSet.value.has(e.id)) return false
    if (!q) return true
    return JSON.stringify(e).toLowerCase().includes(q)
  })
})
</script>

<template>
  <div class="detail">
    <div v-if="loading || !detail" class="loading-state">
      <Spinner size="md" />
      <Text type="supporting" size="sm">正在读取会话…</Text>
    </div>

    <template v-else>
      <header class="detail-head">
        <div class="title-row">
          <h1 class="title" :title="summary.name">{{ summary.name }}</h1>
          <Badge variant="neutral" label="pi" />
        </div>
        <div class="meta-row">
          <span class="meta" :title="detail.header.cwd">{{ detail.header.cwd }}</span>
          <span class="dot">·</span>
          <span class="meta mono">{{ formatTime(detail.header.timestamp) }}</span>
          <span class="dot">·</span>
          <span class="meta">时长 <b class="mono">{{ formatDuration(detail.stats.durationMs) }}</b></span>
        </div>
      </header>

      <StatsBar :stats="detail.stats" />

      <div class="controls">
        <div class="search">
          <TextInput
            label="搜索条目"
            is-label-hidden
            type="search"
            size="sm"
            start-icon="search"
            placeholder="在条目中搜索…"
            :model-value="query"
            has-clear
            width="240"
            @update:model-value="query = $event"
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          :label="expandThinking ? '收起思考' : '展开思考'"
          @click="expandThinking = !expandThinking"
        />
        <CheckboxInput v-model="activeOnly" label="仅当前分支" size="sm" />
        <span class="count mono">{{ visibleEntries.length }} / {{ detail.entries.length }}</span>
      </div>

      <div class="entries">
        <EntryNode
          v-for="e in visibleEntries"
          :key="e.id"
          :entry="e"
          :active="activeSet.has(e.id)"
        />
        <div v-if="visibleEntries.length === 0" class="entries-empty">没有匹配的条目</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.detail {
  max-width: 1040px;
  margin: 0 auto;
  padding: 18px 26px 48px;
}
.loading-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 72px 0;
  color: var(--dim);
  font-size: 12.5px;
}

.detail-head {
  margin-bottom: 12px;
}
.title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
.meta b {
  color: var(--text-2);
  font-weight: 500;
}
.dot {
  color: var(--faint);
}

.controls {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  margin: 12px 0 4px;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}
.count {
  margin-left: auto;
  font-size: 11px;
  color: var(--faint);
}

.entries {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
}
.entries-empty {
  padding: 40px 0;
  text-align: center;
  font-size: 12px;
  color: var(--faint);
}

@media (max-width: 760px) {
  .detail {
    padding: 14px 16px 40px;
  }
  .controls {
    flex-wrap: wrap;
  }
  .search input {
    width: 100%;
  }
}
</style>
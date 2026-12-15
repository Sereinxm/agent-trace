<!-- 会话统计：单行数字条，I/O 与成本用等宽字体 -->
<script setup lang="ts">
import { formatCompact, formatCost } from '../lib/format'
import type { SessionStats } from '../types'

defineProps<{ stats: SessionStats }>()
</script>

<template>
  <div class="stats" role="list">
    <span class="stat" role="listitem"><i>消息</i><b>{{ stats.messageCount }}</b></span>
    <span class="stat" role="listitem"><i>回合</i><b>{{ stats.assistantTurns }}</b></span>
    <span class="stat" role="listitem"><i>工具</i><b>{{ stats.toolCalls }}</b></span>
    <span class="stat" role="listitem"><i>推理字符</i><b>{{ formatCompact(stats.thinkingChars) }}</b></span>
    <span class="stat" role="listitem"><i>输入</i><b>{{ formatCompact(stats.input) }}</b></span>
    <span class="stat" role="listitem"><i>输出</i><b>{{ formatCompact(stats.output) }}</b></span>
    <span class="stat" role="listitem"><i>缓存</i><b>{{ formatCompact(stats.cacheRead) }} / {{ formatCompact(stats.cacheWrite) }}</b></span>
    <span class="stat" role="listitem"><i>推理 tok</i><b>{{ formatCompact(stats.reasoning) }}</b></span>
    <span class="stat" role="listitem"><i>总计</i><b>{{ formatCompact(stats.totalTokens) }}</b></span>
    <span v-if="stats.totalCost > 0" class="stat cost" role="listitem">
      <i>成本</i><b>{{ formatCost(stats.totalCost) }}</b>
    </span>
  </div>
</template>

<style scoped>
.stats {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin: 0 0 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
  overflow: hidden;
}
.stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 8px 13px;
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
}
.stat b {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 550;
  color: var(--text);
}
.stat:nth-child(2) b { color: var(--assistant); }
.stat:nth-child(3) b { color: var(--tool); }
.stat:nth-child(4) b { color: var(--think); }
.stat:nth-child(5) b { color: var(--user); }
.stat:nth-child(6) b { color: var(--pink); }
.stat:nth-child(7) b { color: var(--purple); }
.stat:nth-child(8) b { color: var(--think); }
.stat:nth-child(9) b { color: var(--yellow); }
.stat.cost b {
  color: var(--success);
}
</style>
<!-- 复制按钮：使用 Astryx Clipboard hook，带「已复制」反馈 -->
<script setup lang="ts">
import { Button } from '@astryx-vue/core/Button'
import { useClipboard } from '@astryx-vue/core'

const props = defineProps<{
  text: string
  label?: string
}>()

const { copy, isCopied } = useClipboard()
</script>

<template>
  <span class="copy-wrap" @click.stop>
    <Button
      variant="ghost"
      size="sm"
      :label="isCopied ? '已复制' : (label ?? '复制')"
      @click="copy(props.text)"
    />
  </span>
</template>

<style scoped>
.copy-wrap {
  display: inline-flex;
}
</style>
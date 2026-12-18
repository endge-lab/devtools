<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  icon: Component
  title: string
  detail?: string | null
  tone?: 'neutral' | 'wait' | 'err'
}>()
</script>

<template>
  <div class="empty" :class="tone ?? 'neutral'">
    <component :is="icon" :size="28" :stroke-width="1.5" class="empty-icon" :class="{ spin: tone === 'wait' }" />
    <div class="empty-title">
      {{ title }}
    </div>
    <div v-if="detail" class="empty-detail">
      {{ detail }}
    </div>
    <slot />
  </div>
</template>

<style scoped>
.empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; height: 100%; min-height: 160px; padding: 24px; text-align: center; }
.empty-icon { color: var(--faint); }
.empty.wait .empty-icon { color: var(--info); }
.empty.err .empty-icon { color: var(--err); }
.empty-title { font-size: 13px; font-weight: 600; }
.empty-detail { max-width: 420px; color: var(--muted); }
.spin { animation: spin 1.2s linear infinite; }
</style>

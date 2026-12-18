<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import { computed } from 'vue'
import { sectionOpen, toggleSection } from '../ui-state'

const props = withDefaults(defineProps<{
  id: string
  title: string
  count?: number | null
  defaultOpen?: boolean
}>(), { count: null, defaultOpen: true })

const open = computed(() => sectionOpen(props.id, props.defaultOpen))
</script>

<template>
  <section class="section">
    <button type="button" class="section-header" :aria-expanded="open" @click="toggleSection(id, defaultOpen)">
      <ChevronRight :size="12" class="chevron" :class="{ open }" />
      <span class="section-title">{{ title }}</span>
      <span v-if="count !== null" class="count">{{ count }}</span>
      <span class="section-actions" @click.stop><slot name="actions" /></span>
    </button>
    <div v-if="open" class="section-body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.section { border-top: 1px solid var(--border); }
.section-header { display: flex; align-items: center; gap: 4px; width: 100%; height: 26px; padding: 0 6px; border: 0; border-radius: 0; background: transparent; text-align: left; font-weight: 600; }
.section-header:hover { background: var(--hover); }
.chevron { color: var(--muted); transition: transform .12s; flex: none; }
.chevron.open { transform: rotate(90deg); }
.section-title { flex: 1; }
.count { min-width: 16px; padding: 0 5px; border-radius: 8px; background: var(--chip); color: var(--muted); font-size: 10px; font-weight: 500; text-align: center; }
.section-actions { display: inline-flex; }
.section-body { padding: 2px 6px 8px 22px; }
</style>

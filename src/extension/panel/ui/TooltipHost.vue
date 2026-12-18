<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { tooltipState } from '../tooltip'

const element = ref<HTMLElement | null>(null)
const position = ref({ left: 0, top: 0 })
// До измерения подсказка невидима: иначе на кадр мелькнёт на прежнем месте.
const placed = ref(false)
// Первая строка — название, остальные — пояснение.
const lines = computed(() => tooltipState.text.split('\n'))
const GAP = 6
const MARGIN = 4

// Под элементом по центру; если не помещается — над ним; по горизонтали прижимается к краям окна.
watch(() => [tooltipState.visible, tooltipState.text, tooltipState.anchor] as const, async () => {
  placed.value = false
  if (!tooltipState.visible) {
    return
  }
  await nextTick()
  const box = element.value?.getBoundingClientRect()
  if (!box) {
    return
  }
  const { anchor } = tooltipState
  const center = (anchor.left + anchor.right) / 2
  const left = Math.min(Math.max(MARGIN, center - box.width / 2), window.innerWidth - box.width - MARGIN)
  const below = anchor.bottom + GAP
  const top = below + box.height > window.innerHeight - MARGIN ? Math.max(MARGIN, anchor.top - GAP - box.height) : below
  position.value = { left, top }
  placed.value = true
}, { deep: true })
</script>

<template>
  <div
    v-show="tooltipState.visible"
    ref="element"
    class="tooltip"
    role="tooltip"
    :style="{ left: `${position.left}px`, top: `${position.top}px`, visibility: placed ? 'visible' : 'hidden' }"
  >
    <div v-for="(line, index) in lines" :key="index" :class="{ heading: index === 0 && lines.length > 1 }">
      {{ line }}
    </div>
  </div>
</template>

<style scoped>
.tooltip { position: fixed; z-index: 1000; max-width: 320px; padding: 4px 8px; border-radius: 4px; background: var(--tip-bg); color: var(--tip-fg); box-shadow: 0 2px 8px rgba(0, 0, 0, .25); font-size: 11px; line-height: 1.4; overflow-wrap: anywhere; pointer-events: none; }
.heading { font-weight: 600; }
</style>

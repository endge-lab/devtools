<script setup lang="ts">
import type { Component } from 'vue'
import { computed } from 'vue'
import { vTip } from '../tooltip'

const props = defineProps<{
  icon: Component
  label: string
  // Пояснение под названием действия, например почему кнопка недоступна.
  hint?: string | null
  active?: boolean
  disabled?: boolean
}>()

defineEmits<{ click: [event: MouseEvent] }>()

const tip = computed(() => (props.hint ? `${props.label}\n${props.hint}` : props.label))
</script>

<template>
  <!-- Обёртка получает наведение и на disabled-кнопке: Chrome не шлёт ей события мыши. -->
  <span v-tip="tip" class="icon-button-wrap">
    <button
      type="button"
      class="icon-button"
      :class="{ active }"
      :aria-label="label"
      :aria-pressed="active"
      :disabled="disabled"
      @click="$emit('click', $event)"
    >
      <component :is="icon" :size="14" :stroke-width="2" />
    </button>
  </span>
</template>

<style scoped>
.icon-button-wrap { display: inline-flex; }
.icon-button { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--muted); }
.icon-button:hover:not(:disabled) { background: var(--hover); color: var(--fg); }
.icon-button.active { background: var(--accent-bg); color: var(--accent); }
.icon-button:disabled { opacity: .35; pointer-events: none; }
</style>

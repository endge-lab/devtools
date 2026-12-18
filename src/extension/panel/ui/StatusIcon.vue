<script setup lang="ts">
import { computed } from 'vue'
import { vTip } from '../tooltip'
import { statusPresentation } from './presentation'

const props = defineProps<{ status: string | null }>()
const presentation = computed(() => statusPresentation(props.status))
</script>

<template>
  <span v-if="presentation" v-tip="presentation.label" class="status-icon" :aria-label="presentation.label">
    <component :is="presentation.icon" :size="12" :stroke-width="2.25" :color="presentation.color" :class="{ spin: presentation.spin }" :fill="presentation.running ? presentation.color : 'none'" />
  </span>
</template>

<style scoped>
.status-icon { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex: none; }
.spin { animation: spin 1.2s linear infinite; }
</style>

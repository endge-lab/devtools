<script setup lang="ts">
import type { EncodedValue } from '../../../protocol/value'
import { Braces, ChevronRight, Crosshair } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { vTip } from '../tooltip'

export type ValueLoader = (path: string[], offset: number) => Promise<EncodedValue | null>
// Элемент массива можно найти на странице: hover подсвечивает, select выбирает, leave снимает.
export type ValueLocator = (path: string[], mode: 'hover' | 'select' | 'leave') => void

defineOptions({ name: 'ValueTree' })

const props = withDefaults(defineProps<{
  value: EncodedValue
  name?: string | null
  depth?: number
  // Корень показывает поля объекта сразу, без строки «{…}», как props в Vue/React DevTools.
  root?: boolean
  // Выражение привязки: показывается иконкой с подсказкой.
  hint?: string | null
  // Ленивые ветви (`t: 'lazy'`) догружаются загрузчиком по пути при раскрытии.
  path?: string[]
  loader?: ValueLoader | null
  // Новая ревизия данных: раскрытые ленивые ветви перечитываются.
  revision?: number
  locator?: ValueLocator | null
  // Узел — элемент массива: для него доступен поиск на странице.
  item?: boolean
}>(), { name: null, depth: 0, root: false, hint: null, path: () => [], loader: null, revision: 0, locator: null, item: false })

const expanded = ref(false)
const loaded = ref<EncodedValue | null>(null)
const loading = ref(false)
// Ветвь не пришла: узел ушёл со страницы или клиент в приложении старше и не умеет догружать.
const failed = ref(false)

const effective = computed<EncodedValue>(() => props.value.t === 'lazy' || props.value.t === 'array' ? loaded.value ?? props.value : props.value)

const locatable = computed(() => Boolean(props.locator) && props.item && (effective.value.t === 'object' || (props.value.t === 'lazy' && props.value.kind !== 'array')))
const childItems = computed(() => effective.value.t === 'array')

function locate(mode: 'hover' | 'select' | 'leave'): void {
  if (locatable.value) {
    props.locator!(props.path, mode)
  }
}

const children = computed<Array<[string, EncodedValue]>>(() => {
  const value = effective.value
  if (value.t === 'object') {
    return value.entries
  }
  if (value.t === 'array') {
    const start = value.offset ?? 0
    return value.items.map((item, index) => [String(start + index), item])
  }
  return []
})

const valueClass = computed(() => `t-${props.value.t === 'lazy' ? props.value.kind : effective.value.t}`)

const omitted = computed(() => (effective.value.t === 'object' || effective.value.t === 'array') ? effective.value.omitted ?? 0 : 0)
const expandable = computed(() => props.value.t === 'lazy' ? props.value.size > 0 : children.value.length > 0)
const canLoadMore = computed(() => Boolean(props.loader) && effective.value.t === 'array' && omitted.value > 0)

async function load(offset = 0): Promise<void> {
  if (!props.loader || loading.value) {
    return
  }
  loading.value = true
  try {
    const next = await props.loader(props.path, offset)
    failed.value = !next
    if (!next) {
      return
    }
    // Следующая страница массива дописывается к уже показанной (загруженной или пришедшей сразу).
    const current = loaded.value ?? (props.value.t === 'array' ? props.value : null)
    if (offset > 0 && current?.t === 'array' && next.t === 'array') {
      loaded.value = { t: 'array', items: [...current.items, ...next.items], ...(next.omitted ? { omitted: next.omitted } : {}), ...(current.offset ? { offset: current.offset } : {}) }
    }
    else {
      loaded.value = next
    }
  }
  finally {
    loading.value = false
  }
}

function toggle(): void {
  if (!expandable.value) {
    return
  }
  expanded.value = !expanded.value
  if (expanded.value && props.value.t === 'lazy' && !loaded.value) {
    void load()
  }
}

async function loadMore(): Promise<void> {
  const value = effective.value
  if (value.t === 'array') {
    await load((value.offset ?? 0) + value.items.length)
  }
}

// Пришло новое значение (другой узел или обновление): дозагруженные страницы массива сбрасываются.
watch(() => props.value, () => {
  if (props.value.t !== 'lazy') {
    loaded.value = null
  }
})

watch(() => props.revision, () => {
  if (props.value.t === 'lazy' && expanded.value) {
    void load()
  }
  else {
    loaded.value = null
  }
})

const summary = computed(() => {
  const value = props.value
  switch (value.t) {
    case 'undefined':
    case 'null':
      return value.t
    case 'boolean':
    case 'number':
      return String(value.v)
    case 'string':
      return JSON.stringify(value.v)
    case 'array':
      return `Array(${(value.offset ?? 0) + value.items.length + (value.omitted ?? 0)})`
    case 'object':
      return value.entries.length + (value.omitted ?? 0) === 0 ? '{}' : `{…}`
    case 'lazy':
      return value.kind === 'array' ? `Array(${value.size})` : value.size === 0 ? '{}' : `{…} ${value.size}`
    case 'truncated':
      return value.reason === 'circular' ? '[Circular]' : value.reason === 'depth' ? '[…]' : '[обрезано]'
    case 'other':
      return value.v
    default:
      return ''
  }
})

const valueTitle = computed(() => {
  const value = props.value
  if (value.t === 'string') {
    return value.truncated ? `${value.v}…\n(строка обрезана)` : value.v
  }
  if (value.t === 'truncated') {
    return value.reason === 'circular' ? 'Циклическая ссылка' : value.reason === 'depth' ? 'Глубина ограничена' : `Обрезано: ${value.reason}`
  }
  if (value.t === 'lazy') {
    return value.kind === 'array' ? `Массив из ${value.size} элементов: загрузится при раскрытии` : `Объект из ${value.size} полей: загрузится при раскрытии`
  }
  return undefined
})
</script>

<template>
  <div class="value-tree">
    <template v-if="root">
      <ValueTree v-for="[key, child] in children" :key="key" :name="key" :value="child" :depth="0" :path="[...path, key]" :loader="loader" :revision="revision" :locator="locator" :item="childItems" />
      <div v-if="omitted" class="more">
        ещё {{ omitted }}
      </div>
      <div v-if="!children.length && !omitted" class="none">
        нет
      </div>
    </template>
    <template v-else>
      <div class="row" :class="{ clickable: expandable }" :style="{ paddingLeft: `${depth * 12}px` }" @click="toggle" @mouseenter="locate('hover')" @mouseleave="locate('leave')">
        <span class="twisty"><ChevronRight v-if="expandable" :size="11" :class="{ open: expanded }" /></span>
        <span v-if="name !== null" class="key">{{ name }}</span>
        <span v-if="name !== null" class="colon">:</span>
        <span v-tip="valueTitle" class="value" :class="valueClass">{{ summary }}<template v-if="value.t === 'string' && value.truncated">…</template></span>
        <span v-if="hint" v-tip="hint" class="hint"><Braces :size="11" /></span>
        <button v-if="locatable" v-tip="'Показать строку в таблице на странице и в дереве'" type="button" class="locate" @click.stop="locate('select')">
          <Crosshair :size="11" />
        </button>
      </div>
      <template v-if="expandable && expanded">
        <div v-if="failed && !loading && !children.length" v-tip="'Узел ушёл со страницы, или @endge/devtools в приложении старше расширения и не догружает вложенные значения'" class="more" :style="{ paddingLeft: `${(depth + 1) * 12 + 14}px` }">
          не удалось загрузить
        </div>
        <div v-if="loading && !children.length" class="more" :style="{ paddingLeft: `${(depth + 1) * 12 + 14}px` }">
          загрузка…
        </div>
        <ValueTree v-for="[key, child] in children" :key="key" :name="key" :value="child" :depth="depth + 1" :path="[...path, key]" :loader="loader" :revision="revision" :locator="locator" :item="childItems" />
        <div v-if="canLoadMore" class="more" :style="{ paddingLeft: `${(depth + 1) * 12 + 14}px` }">
          <button v-tip="'Загрузить следующие 50 элементов'" type="button" class="link" :disabled="loading" @click="loadMore">
            показать ещё (осталось {{ omitted }})
          </button>
        </div>
        <div v-else-if="omitted" class="more" :style="{ paddingLeft: `${(depth + 1) * 12 + 14}px` }">
          ещё {{ omitted }}
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 2px; min-height: 18px; white-space: nowrap; font: 11.5px/18px ui-monospace, SFMono-Regular, Menlo, monospace; }
.row.clickable { cursor: pointer; }
.row:hover { background: var(--hover); }
.twisty { display: inline-flex; width: 12px; flex: none; justify-content: center; color: var(--muted); }
.twisty svg { transition: transform .12s; }
.twisty svg.open { transform: rotate(90deg); }
.key { color: var(--key); }
.colon { margin-right: 4px; color: var(--muted); }
.value { overflow: hidden; text-overflow: ellipsis; }
.t-string { color: var(--string); }
.t-number, .t-boolean { color: var(--number); }
.t-undefined, .t-null { color: var(--muted); }
.t-truncated { color: var(--warn); }
.t-object, .t-array, .t-other { color: var(--fg); }
.hint { display: inline-flex; margin-left: 4px; color: var(--muted); cursor: help; }
.more, .none { color: var(--muted); font: 11px/18px ui-monospace, SFMono-Regular, Menlo, monospace; }
.more { padding-left: 14px; }
.locate { display: none; align-items: center; margin-left: 6px; padding: 0 3px; border: 0; border-radius: 3px; background: transparent; color: var(--accent); cursor: pointer; }
.row:hover .locate { display: inline-flex; }
.locate:hover { background: var(--accent-bg); }
.link { padding: 0; border: 0; background: transparent; color: var(--accent); font: inherit; }
.link:hover { text-decoration: underline; }
</style>

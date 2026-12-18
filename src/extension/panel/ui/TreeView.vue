<script setup lang="ts">
import type { FrameState } from '../connection'
import type { DomainFocus } from '../focus'
import type { TreeNode } from '../tree-model'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, EyeOff, Hand, Orbit, Play, Search, SlidersHorizontal } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { componentsKey, sendCommand } from '../connection'
import { FOCUS_LABELS } from '../focus'
import { vTip } from '../tooltip'
import { uiState } from '../ui-state'
import { isOpen, setOpen } from '../use-tree'
import IconButton from './IconButton.vue'
import { typePresentation } from './presentation'
import StatusIcon from './StatusIcon.vue'

const props = defineProps<{
  frame: FrameState
  tree: TreeNode[]
  parents: Map<string, string | null>
  focus: DomainFocus | null
}>()

interface Row {
  node: TreeNode
  depth: number
  open: boolean
  hasChildren: boolean
}

interface Kept {
  node: TreeNode
  children: Kept[]
}

const domain = computed(() => props.frame.domain!)
const query = computed(() => uiState.filter.trim().toLowerCase())

// Фильтры: цепочка выбранного runtime, скрытие незапущенных и поиск (с предками найденного).
const kept = computed<Kept[]>(() => {
  const roles = props.focus?.roles ?? null
  const visit = (nodes: TreeNode[]): Kept[] => {
    const result: Kept[] = []
    for (const node of nodes) {
      if (roles && node.kind === 'domain' && !roles.has(node.domain!.key)) {
        continue
      }
      if (uiState.hideNotStarted && node.status === 'not-started') {
        continue
      }
      const children = visit(node.children)
      if (query.value && node.kind !== 'info') {
        const texts = [node.title, node.subtitle, node.domain?.identity, node.component?.item.identity, node.chip]
        if (!texts.some(text => text?.toLowerCase().includes(query.value)) && children.length === 0) {
          continue
        }
      }
      else if (query.value && node.kind === 'info') {
        continue
      }
      result.push({ node, children })
    }
    return result
  }
  return visit(props.tree)
})

const rows = computed<Row[]>(() => {
  const result: Row[] = []
  const walk = (items: Kept[], depth: number): void => {
    for (const { node, children } of items) {
      const hasChildren = node.expandable || children.length > 0
      // Поиск и цепочка раскрывают найденное: иначе его пришлось бы искать вручную.
      const forced = Boolean(query.value) || (props.focus !== null && node.kind === 'domain' && node.role !== null && node.role !== 'inside')
      const open = hasChildren && (forced || isOpen(node.key, node.defaultOpen))
      result.push({ node, depth, open, hasChildren })
      if (open) {
        walk(children, depth + 1)
      }
    }
  }
  walk(kept.value, 0)
  return result
})

// Ленивая загрузка: раскрытые узлы запрашивают свои списки; после перерисовки страницы — заново.
// Запрос помнит frame и ревизию: после остановки инспекции, переподключения или смены frame
// списки сбрасываются, и отметка «уже запрошено» не должна оставлять вечную загрузку.
const requested = new Map<string, string>()
const RETRY_MS = 3_000
let retryTimer: ReturnType<typeof setTimeout> | null = null
function requestLists(): void {
  const frame = props.frame
  const generation = `${frame.key}#${frame.componentsRevision}`
  const now = Date.now()
  let waiting = false
  for (const row of rows.value) {
    const lazy = row.node.lazy
    if (!row.open || !lazy) {
      continue
    }
    const key = componentsKey(lazy.runtimeId, lazy.parentId)
    const loaded = Boolean(frame.components[key])
    const previous = requested.get(key)
    const [previousGeneration, previousAt] = previous ? previous.split('@') : [null, '0']
    if (previousGeneration === generation && (loaded || now - Number(previousAt) < RETRY_MS)) {
      waiting ||= !loaded
      continue
    }
    requested.set(key, `${generation}@${now}`)
    sendCommand(frame, 'components:list', { runtimeId: lazy.runtimeId, parentId: lazy.parentId })
    waiting = true
  }
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  // Ответ мог потеряться (страница перезагрузилась): незагруженный список запрашивается повторно.
  if (waiting) {
    retryTimer = setTimeout(requestLists, RETRY_MS)
  }
}
watch([rows, () => props.frame.componentsRevision, () => props.frame.key, () => props.frame.components], requestLists, { immediate: true })
onBeforeUnmount(() => {
  if (retryTimer) {
    clearTimeout(retryTimer)
  }
})

const runtimeTotals = computed(() => {
  const runtimes = domain.value.nodes.filter(node => node.kind === 'runtime' || node.kind === 'composition' || node.kind === 'host')
  return {
    total: runtimes.length,
    running: runtimes.filter(node => ['running', 'active', 'mounted'].includes(node.status ?? '')).length,
  }
})

function toggle(row: Row): void {
  if (row.hasChildren) {
    setOpen(row.node.key, !row.open)
  }
}

function select(row: Row): void {
  if (row.node.kind !== 'info') {
    uiState.selected = row.node.key
  }
}

function expandAll(): void {
  uiState.collapsed.clear()
  for (const row of rows.value) {
    if (row.node.kind === 'domain' && row.hasChildren && !row.node.lazy) {
      uiState.expanded.add(row.node.key)
    }
  }
}

function collapseAll(): void {
  uiState.expanded.clear()
  for (const row of rows.value) {
    if (row.hasChildren && row.depth > 0) {
      uiState.collapsed.add(row.node.key)
    }
  }
}

// Подсветка на странице при наведении: узел или все компоненты композиции; одно сообщение на смену строки.
let highlighted = ''
function highlight(node: TreeNode | null): void {
  const id = node?.highlightId ?? null
  const hostIds = id ? [] : node?.highlightHosts ?? []
  const key = `${id ?? ''}|${hostIds.join(',')}`
  if (key !== highlighted) {
    highlighted = key
    sendCommand(props.frame, 'inspector:highlight', { id, hostIds })
  }
}

// Клавиатура как в Elements: ↑/↓ — соседние строки, →/← — раскрыть/свернуть или перейти к родителю.
function onKeyDown(event: KeyboardEvent): void {
  const index = rows.value.findIndex(row => row.node.key === uiState.selected)
  const row = rows.value[index]
  const move = (to: number): void => {
    const target = rows.value[Math.max(0, Math.min(rows.value.length - 1, to))]
    if (target && target.node.kind !== 'info') {
      uiState.selected = target.node.key
    }
  }
  switch (event.key) {
    case 'ArrowDown':
      move(index + 1)
      break
    case 'ArrowUp':
      move(index <= 0 ? 0 : index - 1)
      break
    case 'ArrowRight':
      if (row?.hasChildren && !row.open) {
        setOpen(row.node.key, true)
      }
      else {
        move(index + 1)
      }
      break
    case 'ArrowLeft':
      if (row?.hasChildren && row.open) {
        setOpen(row.node.key, false)
      }
      else if (row) {
        const parent = props.parents.get(row.node.key)
        if (parent) {
          uiState.selected = parent
        }
      }
      break
    default:
      return
  }
  event.preventDefault()
}

const treeElement = ref<HTMLElement | null>(null)
watch(() => uiState.selected, async (key) => {
  await nextTick()
  treeElement.value?.querySelector(`[data-key="${CSS.escape(key ?? '')}"]`)?.scrollIntoView({ block: 'nearest' })
})

function tip(node: TreeNode): string {
  if (node.tip) {
    return node.tip
  }
  const lines = [`${typePresentation(node.type).label}${node.domain?.identity ? ` · ${node.domain.identity}` : ''}`]
  if (node.role && node.role !== 'ancestor') {
    lines.push(FOCUS_LABELS[node.role])
  }
  return lines.join('\n')
}
</script>

<template>
  <div class="tree-view">
    <div class="context">
      <span v-tip="domain.workspace ? `Workspace\n${domain.workspace.identity}` : 'Workspace'" class="context-item">
        <Orbit :size="13" color="#f97316" />
        <b>{{ domain.workspace?.displayName ?? '—' }}</b>
      </span>
      <span v-for="facet in domain.facets" :key="facet.facet" v-tip="`Активный фасет\n${facet.facet} = ${facet.selection}`" class="chip">
        <SlidersHorizontal :size="11" />
        {{ facet.facetName ?? facet.facet }}: <b>{{ facet.selectionName ?? facet.selection }}</b>
      </span>
      <span class="spacer" />
      <span v-tip="`Запущено runtime: ${runtimeTotals.running} из ${runtimeTotals.total}\nСнимок: ${new Date(domain.generatedAt).toLocaleTimeString()}`" class="context-item">
        <Play :size="11" color="var(--ok)" fill="var(--ok)" />
        {{ runtimeTotals.running }}<span class="faint">/{{ runtimeTotals.total }}</span>
      </span>
    </div>

    <div class="toolbar">
      <label class="search">
        <Search :size="13" />
        <input v-model="uiState.filter" placeholder="Поиск по имени" spellcheck="false">
      </label>
      <IconButton :icon="ChevronsUpDown" label="Развернуть домен" hint="Компоненты раскрываются отдельно, по мере надобности" @click="expandAll" />
      <IconButton :icon="ChevronsDownUp" label="Свернуть всё" @click="collapseAll" />
      <IconButton :icon="EyeOff" label="Скрыть незапущенные runtime" hint="Объявлены в композиции, но сейчас не созданы" :active="uiState.hideNotStarted" @click="uiState.hideNotStarted = !uiState.hideNotStarted" />
      <span v-if="focus" class="legend">
        <span v-tip="FOCUS_LABELS.upstream" class="legend-item"><i class="dot upstream" />источники</span>
        <span v-tip="FOCUS_LABELS.downstream" class="legend-item"><i class="dot downstream" />зависимые</span>
      </span>
    </div>

    <div ref="treeElement" class="tree" role="tree" tabindex="0" @keydown="onKeyDown" @mouseleave="highlight(null)">
      <div
        v-for="row in rows"
        :key="row.node.key"
        :data-key="row.node.key"
        role="treeitem"
        class="row"
        :class="[`kind-${row.node.kind}`, { selected: row.node.key === uiState.selected, ghost: row.node.status === 'not-started' }, row.node.role ? `role-${row.node.role}` : '']"
        :aria-expanded="row.hasChildren ? row.open : undefined"
        :aria-selected="row.node.key === uiState.selected"
        :style="{ paddingLeft: `${4 + row.depth * 14}px` }"
        @click="select(row)"
        @dblclick="toggle(row)"
        @mouseenter="highlight(row.node)"
      >
        <span class="twisty" @click.stop="toggle(row)">
          <ChevronRight v-if="row.hasChildren" :size="12" :class="{ open: row.open }" />
        </span>
        <template v-if="row.node.kind !== 'info'">
          <span v-tip="tip(row.node)" class="type-icon" :class="{ group: row.node.kind === 'group' }">
            <component :is="typePresentation(row.node.type).icon" :size="14" :stroke-width="1.8" :color="typePresentation(row.node.type).color" />
          </span>
          <span v-tip="row.node.title" class="title">{{ row.node.title }}</span>
          <span v-if="row.node.subtitle" v-tip="row.node.subtitleTip ? `${row.node.subtitleTip}\n${row.node.subtitle}` : row.node.subtitle" class="sub">{{ row.node.subtitle }}</span>
          <span v-if="row.node.chip" v-tip="row.node.kind === 'group' ? row.node.tip : `Ключ повтора: ${row.node.chip}`" class="chip-small">{{ row.node.chip }}</span>
          <span v-if="row.node.manual" v-tip="'Активация вручную: запускается по событию, а не при старте'" class="manual"><Hand :size="11" /></span>
          <span class="spacer" />
          <StatusIcon :status="row.node.status" />
        </template>
        <span v-else class="info">{{ row.node.title }}</span>
      </div>
      <div v-if="rows.length === 0" class="tree-empty">
        {{ query ? 'Ничего не найдено' : 'Нет runtime' }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.tree-view { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.context { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 5px 8px; border-bottom: 1px solid var(--border); }
.context-item { display: inline-flex; align-items: center; gap: 4px; }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 10px; background: var(--chip); }
.toolbar { display: flex; align-items: center; gap: 2px; padding: 4px 6px; border-bottom: 1px solid var(--border); }
.search { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 120px; max-width: 320px; height: 22px; padding: 0 6px; margin-right: 4px; border: 1px solid var(--border); border-radius: 4px; color: var(--muted); }
.search:focus-within { border-color: var(--accent); }
.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--fg); font: inherit; }
.legend { display: inline-flex; gap: 8px; margin-left: auto; padding-right: 4px; font-size: 11px; color: var(--muted); }
.legend-item { display: inline-flex; align-items: center; gap: 4px; }
.dot { width: 8px; height: 8px; border-radius: 2px; }
.dot.upstream { background: var(--upstream); }
.dot.downstream { background: var(--downstream); }
.tree { flex: 1; min-height: 0; overflow: auto; padding: 2px 0; outline: none; }
.row { display: flex; align-items: center; gap: 5px; height: 22px; padding-right: 6px; border-left: 2px solid transparent; white-space: nowrap; cursor: default; }
.row:hover { background: var(--hover); }
.row.selected { background: var(--accent-bg); border-left-color: var(--accent); }
.tree:focus-visible .row.selected { outline: 1px solid var(--accent); outline-offset: -1px; }
.row.role-upstream { border-left-color: var(--upstream); }
.row.role-downstream { border-left-color: var(--downstream); }
.row.role-selected .title { color: var(--accent); }
.row.ghost .title, .row.ghost .type-icon { opacity: .55; }
.row.kind-component .title { font-weight: 400; }
.twisty { display: inline-flex; width: 14px; justify-content: center; flex: none; color: var(--muted); }
.twisty svg { transition: transform .12s; }
.twisty svg.open { transform: rotate(90deg); }
.type-icon { display: inline-flex; flex: none; }
.type-icon.group { opacity: .8; }
.title { overflow: hidden; text-overflow: ellipsis; }
.sub { overflow: hidden; text-overflow: ellipsis; color: var(--muted); font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
.chip-small { flex: none; max-width: 160px; overflow: hidden; padding: 0 5px; border-radius: 8px; background: var(--chip); color: var(--muted); font: 10.5px/16px ui-monospace, SFMono-Regular, Menlo, monospace; text-overflow: ellipsis; }
.manual { display: inline-flex; flex: none; color: var(--muted); }
.info { color: var(--muted); font-style: italic; }
.spacer { flex: 1; }
.faint { color: var(--muted); }
.tree-empty { padding: 16px; color: var(--muted); text-align: center; }
</style>

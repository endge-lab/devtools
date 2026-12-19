<script setup lang="ts">
import type { Component } from 'vue'
import { AppWindow, Crosshair, LoaderCircle, PlugZap, Power, Route, TriangleAlert, Unplug } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { componentsKey, frameLabel, panelState, PROTOCOL_MIN, PROTOCOL_VERSION, selectedFrame, sendCommand } from '../connection'
import { vTip } from '../tooltip'
import { isComponentRuntime } from '../tree-model'
import { uiState } from '../ui-state'
import { useSiteAccess } from '../use-site-access'
import { setOpen, useTree } from '../use-tree'
import DetailsPane from './DetailsPane.vue'
import EmptyState from './EmptyState.vue'
import IconButton from './IconButton.vue'
import TooltipHost from './TooltipHost.vue'
import TreeView from './TreeView.vue'

const now = ref(Date.now())
const timer = setInterval(() => {
  now.value = Date.now()
}, 1_000)
onBeforeUnmount(() => clearInterval(timer))

const manifest = chrome.runtime.getManifest()
const EXTENSION_VERSION = manifest.version_name ?? manifest.version
const { hostname, requesting, feedback, allowSite } = useSiteAccess()

const frame = computed(() => selectedFrame())
const liveFrames = computed(() => panelState.frames.filter(item => !item.disconnected))
const readyFrames = computed(() => liveFrames.value.filter(item => item.status?.state === 'ready' && item.capabilities.inspector))

interface Status {
  tone: 'ok' | 'wait' | 'err'
  icon: Component
  title: string
  detail: string | null
}

// Состояние подключения: в шапке — точка с подсказкой, в теле — пустое состояние с объяснением.
const status = computed<Status>(() => {
  if (panelState.incompatibleProtocol !== null && liveFrames.value.length === 0) {
    const newer = panelState.incompatibleProtocol > PROTOCOL_VERSION
    return newer
      ? { tone: 'err', icon: TriangleAlert, title: 'Расширение устарело', detail: `Страница использует протокол v${panelState.incompatibleProtocol}, расширение поддерживает до v${PROTOCOL_VERSION}. Обновите расширение Endge DevTools.` }
      : { tone: 'err', icon: TriangleAlert, title: 'Клиент в приложении слишком старый', detail: `Страница использует протокол v${panelState.incompatibleProtocol}, расширение поддерживает от v${PROTOCOL_MIN}. Обновите @endge/devtools в приложении и перезапустите его dev-сервер.` }
  }
  if (panelState.port === 'lost') {
    return { tone: 'wait', icon: LoaderCircle, title: 'Переподключение к расширению…', detail: null }
  }
  const current = frame.value
  if (!current || current.disconnected) {
    if (panelState.frames.length > 0) {
      return { tone: 'wait', icon: LoaderCircle, title: 'Ожидание приложения…', detail: 'Страница перезагружается или обновляется через HMR.' }
    }
    return now.value - panelState.connectedAt < 3_000
      ? { tone: 'wait', icon: LoaderCircle, title: 'Поиск Endge на странице…', detail: null }
      : { tone: 'err', icon: Unplug, title: 'Endge DevTools не подключён', detail: hostname.value ? 'Для этого стенда расширению нужен доступ к сайту.' : 'Обновите страницу. Подключите endgeDevtools() в Vite и включите ENDGE_DEVTOOLS_BUILD=1 для сборки стенда.' }
  }
  const state = current.status?.state
  if (state === 'ready') {
    return { tone: 'ok', icon: PlugZap, title: `Подключено · клиент ${current.clientVersion}`, detail: null }
  }
  if (state === 'failed') {
    return { tone: 'err', icon: TriangleAlert, title: 'Endge не запустился', detail: current.status?.detail ?? null }
  }
  if (state === 'unavailable') {
    return { tone: 'err', icon: TriangleAlert, title: 'Endge Core не найден', detail: 'Приложение без Endge или с другим экземпляром @endge/core.' }
  }
  return { tone: 'wait', icon: LoaderCircle, title: 'Endge запускается…', detail: state ?? null }
})

const { focus, tree, byKey, parents } = useTree(frame)
const selectedNode = computed(() => (uiState.selected ? byKey.value.get(uiState.selected) ?? null : null))
const picking = computed(() => readyFrames.value.some(item => item.inspector?.picking))
const inspecting = computed(() => readyFrames.value.some(item => item.inspector?.active))
const hover = computed(() => readyFrames.value.map(item => item.hover).find(node => node) ?? null)
const notices = computed(() => [
  ...readyFrames.value.map(item => item.inspector?.hint).filter((hint): hint is string => Boolean(hint)),
])

// Корневой компонент выбранного runtime: его props — входные props runtime.
const rootId = computed(() => {
  const node = selectedNode.value?.domain
  return node?.hostId && isComponentRuntime(node) ? frame.value?.components[componentsKey(node.hostId, null)]?.rootId ?? null : null
})

// «Домен» подписан, пока панель открыта, и только для выбранного frame.
let subscribedKey: string | null = null
const subscribedAt = ref(0)
watch([() => frame.value?.key, () => frame.value?.disconnected], () => {
  const target = frame.value && !frame.value.disconnected ? frame.value : null
  if (subscribedKey && subscribedKey !== target?.key) {
    const previous = panelState.frames.find(item => item.key === subscribedKey)
    if (previous && !previous.disconnected) {
      sendCommand(previous, 'domain:unsubscribe', {})
    }
    subscribedKey = null
  }
  if (target && subscribedKey !== target.key) {
    sendCommand(target, 'domain:subscribe', {})
    subscribedKey = target.key
    subscribedAt.value = Date.now()
  }
}, { immediate: true })

watch(() => frame.value?.status?.state, (state) => {
  if (state === 'ready') {
    subscribedAt.value = Date.now()
  }
})

// Снимок строится синхронно из уже загруженного Program; если его нет несколько секунд, это сбой, а не загрузка.
const domainLate = computed(() => Boolean(frame.value && !frame.value.domain && now.value - subscribedAt.value > 4_000))

// Выбор в дереве → клиент: данные runtime и props компонента (или корня runtime).
let pinned: string | null = null
let marked = ''
let selectedHost: string | null = null
let expectedPin: string | null = null
watch([() => uiState.selected, rootId, () => frame.value?.key], () => {
  const current = frame.value
  if (!current || current.disconnected || current.status?.state !== 'ready') {
    pinned = null
    marked = ''
    selectedHost = null
    return
  }
  const node = selectedNode.value
  const hostId = node?.domain?.hostId ?? null
  if (hostId !== selectedHost) {
    selectedHost = hostId
    sendCommand(current, 'host:select', { hostId })
  }
  if (node?.domain && hostId && isComponentRuntime(node.domain) && !current.components[componentsKey(hostId, null)]) {
    sendCommand(current, 'components:list', { runtimeId: hostId, parentId: null })
  }
  const target = node?.component?.item.id ?? rootId.value
  if (target && target !== pinned) {
    pinned = target
    expectedPin = target
    sendCommand(current, 'inspector:pin', { id: target })
  }
  else if (!target && pinned) {
    pinned = null
    sendCommand(current, 'inspector:unpin', {})
  }
  // Композиция без своего корневого компонента подсвечивается объединением компонентов внутри неё.
  const hostIds = !target && node?.domain ? node.highlightHosts : []
  const markKey = hostIds.join(',')
  if (markKey !== marked) {
    marked = markKey
    sendCommand(current, 'inspector:mark', { hostIds, title: hostIds.length ? node?.title ?? null : null })
  }
})

// Выбор на странице → дерево раскрывается до компонента, домен сужается до его цепочки.
watch(() => panelState.selection?.node, (node) => {
  if (!node) {
    return
  }
  if (node.id === expectedPin) {
    expectedPin = null
    return
  }
  const current = frame.value
  const domainNode = current?.domain?.nodes.find(item => item.hostId === node.runtimeId)
  if (!current || !domainNode) {
    return
  }
  let parent = domainNode.parentKey
  while (parent) {
    setOpen(`d:${parent}`, true)
    parent = current.domain!.nodes.find(item => item.key === parent)?.parentKey ?? null
  }
  setOpen(`d:${domainNode.key}`, true)
  const trail = node.trail
  for (let index = 1; index < trail.length; index += 1) {
    const listParent = index === 1 ? null : trail[index - 1]!
    const item = current.components[componentsKey(node.runtimeId, listParent)]?.items.find(candidate => candidate.id === trail[index])
    if (item?.kind === 'component') {
      setOpen(`g:${node.runtimeId}|${listParent ?? ''}|${item.identity}`, true)
    }
    if (index < trail.length - 1) {
      setOpen(`c:${trail[index]}`, true)
    }
  }
  pinned = node.id
  uiState.selected = trail.length > 1 ? `c:${trail.at(-1)}` : `d:${domainNode.key}`
  uiState.focusRuntime = node.runtimeId
})

function togglePick(): void {
  const cancel = picking.value
  for (const item of readyFrames.value) {
    if (cancel) {
      sendCommand(item, 'inspector:cancel-pick', {})
    }
    else {
      sendCommand(item, 'inspector:start', { projection: panelState.projection, pick: true })
    }
  }
}

function stopInspection(): void {
  for (const item of readyFrames.value) {
    sendCommand(item, 'inspector:stop', {})
    item.components = {}
    item.componentsRevision += 1
  }
  pinned = null
  panelState.selection = null
}

function toggleFocus(): void {
  uiState.focusRuntime = uiState.focusRuntime ? null : selectedNode.value?.runtimeId ?? null
}

// Высота панели деталей перетаскивается разделителем.
const bodyElement = ref<HTMLElement | null>(null)
const detailsHeight = computed(() => uiState.detailsHeight ?? Math.round(window.innerHeight * 0.4))
function startResize(event: PointerEvent): void {
  const startY = event.clientY
  const startHeight = detailsHeight.value
  const max = (bodyElement.value?.clientHeight ?? window.innerHeight) - 80
  const move = (next: PointerEvent): void => {
    uiState.detailsHeight = Math.min(max, Math.max(80, startHeight - (next.clientY - startY)))
  }
  const up = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
</script>

<template>
  <div class="app">
    <header class="header">
      <img v-tip="`Endge DevTools ${EXTENSION_VERSION}`" src="/icons/endge-32.png" alt="Endge" width="16" height="16" class="logo">
      <IconButton
        :icon="Crosshair"
        :label="picking ? 'Отменить выбор (Esc)' : 'Выбрать компонент на странице'"
        hint="Наведите курсор на страницу и кликните: дерево раскроется до компонента"
        :active="picking"
        :disabled="readyFrames.length === 0"
        @click="togglePick"
      />
      <IconButton
        :icon="Route"
        label="Только цепочка выбранного runtime"
        :hint="uiState.focusRuntime ? 'Сейчас дерево сужено. Нажмите, чтобы показать всё.' : 'Оставить в дереве runtime выбранного узла, его источники и зависимых'"
        :active="Boolean(uiState.focusRuntime)"
        :disabled="!uiState.focusRuntime && !selectedNode?.runtimeId"
        @click="toggleFocus"
      />
      <span v-if="picking" class="hover-info">
        <template v-if="hover">
          <b>{{ hover.componentTitle ?? hover.component }}</b>
          <span v-if="hover.label" class="faint">› {{ hover.label }}</span>
        </template>
        <span v-else class="faint">Наведите на элемент страницы…</span>
      </span>
      <label v-if="liveFrames.length > 1" v-tip="'Фрейм страницы: top-документ или iframe со своим Endge'" class="frames">
        <AppWindow :size="13" />
        <select :value="frame?.key" @change="panelState.selectedFrameKey = ($event.target as HTMLSelectElement).value">
          <option v-for="item in liveFrames" :key="item.key" :value="item.key">
            {{ frameLabel(item) }}
          </option>
        </select>
      </label>
      <span class="spacer" />
      <IconButton v-if="inspecting" :icon="Power" label="Выключить инспекцию компонентов" hint="Снимает подсветку и освобождает данные компонентов на странице" @click="stopInspection" />
      <span v-tip="status.detail ? `${status.title}\n${status.detail}` : status.title" class="status-dot" :class="status.tone" :aria-label="status.title" />
    </header>

    <div v-for="notice in notices" :key="notice" class="notice">
      {{ notice }}
    </div>

    <main ref="bodyElement" class="main">
      <EmptyState v-if="status.tone !== 'ok'" :icon="status.icon" :title="status.title" :detail="status.detail" :tone="status.tone">
        <button v-if="hostname && liveFrames.length === 0 && panelState.incompatibleProtocol === null" type="button" class="site-access-button" :disabled="requesting" @click="allowSite">
          Разрешить доступ к {{ hostname }}
        </button>
        <div v-if="feedback" role="status">
          {{ feedback }}
        </div>
      </EmptyState>
      <template v-else-if="frame?.domain">
        <TreeView class="tree-pane" :frame="frame" :tree="tree" :parents="parents" :focus="focus" />
        <div v-tip="'Перетащите, чтобы изменить высоту'" class="splitter" @pointerdown.prevent="startResize" />
        <DetailsPane class="details-pane" :style="{ height: `${detailsHeight}px` }" :node="selectedNode" :frame="frame" :root-id="rootId" @select="uiState.selected = $event" />
      </template>
      <EmptyState v-else-if="frame?.domainError" :icon="TriangleAlert" title="Домен не собран" :detail="frame.domainError" tone="err" />
      <EmptyState v-else-if="domainLate" :icon="TriangleAlert" title="Снимок домена не пришёл" :detail="`Клиент ${frame?.clientVersion} не ответил. Перезапустите dev-сервер приложения, если пакет @endge/devtools обновлялся, и обновите страницу.`" tone="err" />
      <EmptyState v-else :icon="LoaderCircle" title="Сборка домена…" tone="wait" />
    </main>
    <TooltipHost />
  </div>
</template>

<style>
:root {
  color-scheme: light dark;
  --bg: #fff; --fg: #1f2328; --muted: #656d76; --faint: #8c959f; --border: #d8dee4; --hover: rgba(127, 127, 127, .09); --chip: rgba(127, 127, 127, .12);
  --accent: #7c3aed; --accent-bg: rgba(124, 58, 237, .1);
  --key: #8250df; --string: #0a3069; --number: #0550ae;
  --ok: #1a7f37; --info: #0969da; --warn: #9a6700; --warn-bg: rgba(212, 167, 44, .14); --err: #cf222e; --err-bg: rgba(207, 34, 46, .1);
  --upstream: #0ea5e9; --downstream: #f97316;
  --tip-bg: #1f2328; --tip-fg: #f6f8fa;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #202124; --fg: #e8eaed; --muted: #9aa0a6; --faint: #6b7178; --border: #3c4043;
    --accent: #a78bfa; --accent-bg: rgba(167, 139, 250, .14);
    --key: #c58af9; --string: #a5d6ff; --number: #79c0ff;
    --ok: #56d364; --info: #58a6ff; --warn: #e3b341; --err: #ff7b72;
    --tip-bg: #f1f3f4; --tip-fg: #202124;
  }
}
@keyframes spin { to { transform: rotate(360deg); } }
html, body, #app { height: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 12px/1.4 system-ui, -apple-system, Segoe UI, sans-serif; }
button, select { font: inherit; color: var(--fg); }
button { cursor: pointer; }
button:disabled { cursor: default; }
select { background: var(--bg); border: 1px solid var(--border); border-radius: 4px; padding: 1px 4px; }
button.primary { padding: 4px 10px; border: 0; border-radius: 4px; background: var(--accent); color: #fff; }
button.primary:disabled { opacity: .5; }
</style>

<style scoped>
.app { display: flex; flex-direction: column; height: 100vh; }
.header { display: flex; align-items: center; gap: 4px; height: 30px; padding: 0 8px; border-bottom: 1px solid var(--border); }
.site-access-button { margin-top: 6px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: inherit; cursor: pointer; overflow-wrap: anywhere; }
.site-access-button:disabled { opacity: .6; cursor: default; }
.logo { flex: none; margin-right: 4px; }
.hover-info { display: inline-flex; align-items: center; gap: 5px; margin-left: 4px; overflow: hidden; white-space: nowrap; }
.frames { display: inline-flex; align-items: center; gap: 4px; margin-left: 6px; color: var(--muted); }
.frames select { max-width: 220px; }
.spacer { flex: 1; }
.faint { color: var(--muted); }
.status-dot { flex: none; width: 8px; height: 8px; margin-left: 4px; border-radius: 50%; }
.status-dot.ok { background: var(--ok); }
.status-dot.wait { background: var(--warn); }
.status-dot.err { background: var(--err); }
.notice { padding: 5px 8px; background: var(--warn-bg); }
.main { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.tree-pane { flex: 1; min-height: 0; }
.splitter { flex: none; height: 5px; border-top: 1px solid var(--border); background: var(--bg); cursor: row-resize; }
.splitter:hover { background: var(--accent-bg); }
.details-pane { flex: none; min-height: 80px; }
</style>

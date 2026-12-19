import type {
  ClientCapabilities,
  ClientStatus,
  ComponentList,
  DocumentOpenRequest,
  DomainProjection,
  ExtensionCommands,
  ExtensionCommandType,
  HostDetails,
  HostValue,
  InspectorState,
  NodeDetails,
  NodeSummary,
  NodeValue,
} from '../../protocol/protocol'
import type { BackgroundToPanel, PanelToBackground } from '../messages'
import { reactive } from 'vue'
import { DEVTOOLS_PROTOCOL, DEVTOOLS_PROTOCOL_MIN, negotiateProtocol, readClientMessage } from '../../protocol/protocol'
import { PANEL_PORT } from '../messages'

export interface FrameState {
  // Ключ кадра в панели: frameId Chrome + sessionId клиента; совпадение id узлов между ними допустимо.
  key: string
  frameId: number
  documentId: string | null
  sessionId: string
  url: string
  top: boolean
  title: string
  clientVersion: string
  // Версия протокола, на которой панель говорит с клиентом: меньшая из его и своей.
  protocol: number
  capabilities: ClientCapabilities
  status: ClientStatus | null
  domain: DomainProjection | null
  domainRevision: number
  // Ошибка сборки снимка на стороне клиента; сбрасывается следующим успешным снимком.
  domainError: string | null
  inspector: InspectorState | null
  hover: NodeSummary | null
  // Загруженные списки компонентов: ключ `runtimeId|parentId`.
  components: Record<string, ComponentList>
  // Растёт, когда на странице смонтированы или размонтированы компоненты.
  componentsRevision: number
  host: HostDetails | null
  disconnected: boolean
}

export interface SelectionState {
  frameKey: string
  node: NodeDetails | null
  reason: string | null
}

export const panelState = reactive({
  port: 'connecting' as 'connecting' | 'connected' | 'lost',
  frames: [] as FrameState[],
  selectedFrameKey: null as string | null,
  projection: 'lazy' as 'lazy' | 'eager',
  selection: null as SelectionState | null,
  // Версия клиента вне поддерживаемого диапазона: панель объясняет, что обновить.
  incompatibleProtocol: null as number | null,
  editorResult: null as { status: string, detail?: string } | null,
  // Пояснение клиента (например, строка не отрисована); показывается несколько секунд.
  notice: null as { message: string, at: number } | null,
  // Момент подключения панели: после паузы без hello показываем «клиент отсутствует».
  connectedAt: Date.now(),
})

let port: chrome.runtime.Port | null = null
// Ожидающие ответы на запросы ветвей данных runtime.
const pendingValues = new Map<number, (value: HostValue | null) => void>()
const pendingNodeValues = new Map<number, (value: NodeValue | null) => void>()
let nextRequestId = 1
let navigationListener = false
const tabId = chrome.devtools.inspectedWindow.tabId

export function connectPanel(): void {
  const next = chrome.runtime.connect({ name: PANEL_PORT })
  port = next
  next.onMessage.addListener(message => handle(message as BackgroundToPanel))
  next.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    if (port !== next) {
      return
    }
    port = null
    panelState.port = 'lost'
    // Service worker перезапущен: переподключаемся и заново запрашиваем клиентов.
    setTimeout(connectPanel, 300)
  })
  post({ kind: 'panel:init', tabId })
  panelState.port = 'connected'
  panelState.connectedAt = Date.now()
  if (!navigationListener) {
    navigationListener = true
    chrome.devtools.network.onNavigated.addListener(() => {
      // Навигация может прийти уже после hello нового документа.
      // Отключение конкретного frame сообщает его порт.
      panelState.connectedAt = Date.now()
      sendCommand('all', 'ext:connect', {})
    })
  }
}

export function selectedFrame(): FrameState | null {
  return panelState.frames.find(frame => frame.key === panelState.selectedFrameKey)
    ?? panelState.frames.find(frame => frame.top && !frame.disconnected)
    ?? panelState.frames.find(frame => !frame.disconnected)
    ?? null
}

export function sendCommand<K extends ExtensionCommandType>(frame: FrameState | 'all', type: K, payload: ExtensionCommands[K]): void {
  post({
    kind: 'panel:command',
    frameId: frame === 'all' ? 'all' : frame.frameId,
    sessionId: frame === 'all' ? 'extension' : frame.sessionId,
    ...(frame === 'all' ? {} : { protocol: frame.protocol }),
    type,
    payload,
  })
}

export function openEditor(editorURL: string, request: DocumentOpenRequest): void {
  panelState.editorResult = null
  post({ kind: 'panel:open-editor', editorURL, request })
}

function post(message: PanelToBackground): void {
  try {
    port?.postMessage(message)
  }
  catch {
    panelState.port = 'lost'
  }
}

function handle(message: BackgroundToPanel): void {
  if (!message || typeof message !== 'object') {
    return
  }
  if (message.kind === 'editor-result') {
    panelState.editorResult = { status: message.status, ...(message.detail ? { detail: message.detail } : {}) }
    return
  }
  if (message.kind === 'frame-gone') {
    for (const frame of panelState.frames) {
      if (frame.frameId === message.frameId && (message.documentId === null || frame.documentId === message.documentId)) {
        frame.disconnected = true
      }
    }
    dropStaleSelection()
    return
  }
  if (message.kind !== 'client') {
    return
  }
  const result = readClientMessage(message.envelope)
  if (result.kind === 'incompatible') {
    panelState.incompatibleProtocol = result.protocol
    return
  }
  const protocol = result.kind === 'ok' ? negotiateProtocol((message.envelope as { protocol: number }).protocol) : null
  if (result.kind !== 'ok') {
    return
  }
  const { envelope } = result
  if (envelope.type === 'client:hello') {
    // Совместимый клиент представился: прежнее предупреждение о версии больше не актуально.
    panelState.incompatibleProtocol = null
    const key = `${message.frameId}:${envelope.sessionId}`
    // Новый документ в том же frame вытесняет прежнюю сессию: её ответы дальше игнорируются.
    panelState.frames = panelState.frames.filter(frame => frame.frameId !== message.frameId || frame.key === key)
    let frame = panelState.frames.find(item => item.key === key)
    if (!frame) {
      frame = reactive<FrameState>({
        key,
        frameId: message.frameId,
        documentId: message.documentId,
        sessionId: envelope.sessionId,
        url: envelope.payload.frame.url,
        top: envelope.payload.frame.top,
        title: envelope.payload.frame.title,
        clientVersion: envelope.payload.clientVersion,
        protocol: protocol ?? DEVTOOLS_PROTOCOL,
        capabilities: envelope.payload.capabilities,
        status: null,
        domain: null,
        domainRevision: 0,
        domainError: null,
        inspector: null,
        hover: null,
        components: {},
        componentsRevision: 0,
        host: null,
        disconnected: false,
      })
      panelState.frames.push(frame)
      panelState.frames.sort((left, right) => left.frameId - right.frameId)
      onFrameAdded(frame)
    }
    else {
      Object.assign(frame, {
        url: envelope.payload.frame.url,
        title: envelope.payload.frame.title,
        protocol: protocol ?? DEVTOOLS_PROTOCOL,
        capabilities: envelope.payload.capabilities,
        disconnected: false,
      })
    }
    dropStaleSelection()
    return
  }
  const frame = panelState.frames.find(item => item.frameId === message.frameId && item.sessionId === envelope.sessionId)
  if (!frame) {
    return
  }
  switch (envelope.type) {
    case 'client:status':
      frame.status = envelope.payload
      if (envelope.payload.state !== 'ready') {
        frame.domain = null
      }
      return
    case 'client:goodbye':
      frame.disconnected = true
      dropStaleSelection()
      return
    case 'domain:snapshot':
      // Поздний snapshot прежнего поколения не перезаписывает новый.
      if (envelope.payload.revision > frame.domainRevision) {
        frame.domainRevision = envelope.payload.revision
        frame.domain = envelope.payload.domain
        frame.domainError = null
      }
      return
    case 'domain:error':
      if (envelope.payload.revision > frame.domainRevision) {
        frame.domainRevision = envelope.payload.revision
        frame.domainError = envelope.payload.message
      }
      return
    case 'inspector:state':
      frame.inspector = envelope.payload
      return
    case 'inspector:hover':
      frame.hover = envelope.payload.node
      return
    case 'inspector:selection':
      onSelection(frame, envelope.payload.node, envelope.payload.reason ?? null)
      return
    case 'components:list':
      frame.components[componentsKey(envelope.payload.runtimeId, envelope.payload.parentId)] = envelope.payload
      return
    case 'components:changed':
      frame.componentsRevision += 1
      return
    case 'inspector:notice':
      panelState.notice = { message: envelope.payload.message, at: Date.now() }
      return
    case 'host:details':
      frame.host = envelope.payload
      return
    case 'host:value': {
      const pending = pendingValues.get(envelope.payload.requestId)
      pendingValues.delete(envelope.payload.requestId)
      pending?.(envelope.payload)
      return
    }
    case 'node:value': {
      const pending = pendingNodeValues.get(envelope.payload.requestId)
      pendingNodeValues.delete(envelope.payload.requestId)
      pending?.(envelope.payload)
    }
  }
}

function onSelection(frame: FrameState, node: NodeDetails | null, reason: string | null): void {
  if (node) {
    panelState.selection = { frameKey: frame.key, node, reason: null }
    // «Домен» показывает цепочку выбранного элемента, поэтому следует за его фреймом.
    panelState.selectedFrameKey = frame.key
    // Выбор зафиксирован в одном frame: остальные выходят из режима выбора.
    for (const other of panelState.frames) {
      if (other !== frame && !other.disconnected && other.inspector?.picking) {
        sendCommand(other, 'inspector:cancel-pick', {})
      }
    }
    return
  }
  if (panelState.selection?.frameKey === frame.key || reason === 'no-locator') {
    panelState.selection = { frameKey: frame.key, node: null, reason }
  }
}

function onFrameAdded(frame: FrameState): void {
  // Клиент старше расширения не принял общий ext:connect: подключаем его на его версии.
  if (frame.protocol !== DEVTOOLS_PROTOCOL) {
    sendCommand(frame, 'ext:connect', {})
  }
  if (frame === selectedFrame()) {
    sendCommand(frame, 'domain:subscribe', {})
  }
}

function dropStaleSelection(): void {
  const selection = panelState.selection
  if (selection && !panelState.frames.some(frame => frame.key === selection.frameKey && !frame.disconnected)) {
    panelState.selection = { frameKey: selection.frameKey, node: null, reason: 'disconnected' }
  }
}

export function frameLabel(frame: FrameState): string {
  const kind = frame.top ? 'top' : `iframe #${frame.frameId}`
  let host = frame.url
  try {
    const url = new URL(frame.url)
    host = `${url.host}${url.pathname}`
  }
  catch {}
  return `${kind} · ${host}`
}

export const PROTOCOL_VERSION = DEVTOOLS_PROTOCOL
export const PROTOCOL_MIN = DEVTOOLS_PROTOCOL_MIN

export function componentsKey(runtimeId: string, parentId: string | null): string {
  return `${runtimeId}|${parentId ?? ''}`
}

/**
 * Ветвь значения выбранного узла: path начинается с секции (`componentProps`, `props`, `locals`, `bindings`).
 */
export function requestNodeValue(frame: FrameState, nodeId: string, path: string[], offset = 0): Promise<NodeValue | null> {
  const requestId = nextRequestId++
  return new Promise((resolve) => {
    pendingNodeValues.set(requestId, resolve)
    sendCommand(frame, 'node:value', { requestId, nodeId, path, offset })
    setTimeout(() => {
      if (pendingNodeValues.delete(requestId)) {
        resolve(null)
      }
    }, 5_000)
  })
}

/**
 * Ветвь данных runtime по пути; ответ приходит отдельным сообщением клиента.
 */
export function requestHostValue(frame: FrameState, hostId: string, revision: number, path: string[], offset = 0): Promise<HostValue | null> {
  const requestId = nextRequestId++
  return new Promise((resolve) => {
    pendingValues.set(requestId, resolve)
    sendCommand(frame, 'host:value', { requestId, hostId, revision, path, offset })
    setTimeout(() => {
      if (pendingValues.delete(requestId)) {
        resolve(null)
      }
    }, 5_000)
  })
}

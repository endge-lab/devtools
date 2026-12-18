import type { DocumentOpenRequest } from '../protocol/protocol'
import type { BackgroundToContent, BackgroundToPanel, ContentToBackground } from './messages'
import { createEnvelope, isRecord, readClientMessage } from '../protocol/protocol'
import { CONTENT_PORT, PANEL_PORT, readPanelMessage, sameURL } from './messages'

interface ContentEntry {
  port: chrome.runtime.Port
  tabId: number
  windowId: number | null
  frameId: number
  documentId: string | null
  url: string
  editor: { backendURL: string | null, workspaceIdentity: string | null } | null
  // Последнее представление клиента (в т.ч. с несовместимым протоколом): панель, открытая позже, узнает о нём сразу.
  hello: unknown
}

// Панель принадлежит одной проверяемой вкладке; данные других вкладок в неё не попадают.
const panels = new Map<number, chrome.runtime.Port>()
const contents = new Set<ContentEntry>()

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PANEL_PORT) {
    connectPanel(port)
  }
  else if (port.name === CONTENT_PORT) {
    connectContent(port)
  }
})

function connectPanel(port: chrome.runtime.Port): void {
  let tabId: number | null = null
  port.onMessage.addListener((raw) => {
    const message = readPanelMessage(raw)
    if (!message) {
      return
    }
    if (message.kind === 'panel:init') {
      tabId = message.tabId
      panels.get(tabId)?.disconnect()
      panels.set(tabId, port)
      for (const entry of contents) {
        if (entry.tabId === tabId && entry.hello) {
          postToPanel(tabId, { kind: 'client', frameId: entry.frameId, documentId: entry.documentId, envelope: entry.hello })
        }
      }
      broadcast(tabId, 'all', 'extension', 'ext:connect', {})
      return
    }
    if (tabId === null) {
      return
    }
    if (message.kind === 'panel:command') {
      broadcast(tabId, message.frameId, message.sessionId, message.type, message.payload, message.protocol)
    }
    else {
      void openEditor(port, message.editorURL, message.request)
    }
  })
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    if (tabId !== null && panels.get(tabId) === port) {
      panels.delete(tabId)
      // DevTools закрыт: клиенты снимают подписки, session и подсветку.
      broadcast(tabId, 'all', 'extension', 'ext:disconnect', {})
    }
  })
}

function connectContent(port: chrome.runtime.Port): void {
  const sender = port.sender
  const tabId = sender?.tab?.id
  if (tabId === undefined || sender?.frameId === undefined) {
    port.disconnect()
    return
  }
  const entry: ContentEntry = {
    port,
    tabId,
    windowId: sender.tab?.windowId ?? null,
    frameId: sender.frameId,
    documentId: sender.documentId ?? null,
    url: sender.url ?? '',
    editor: null,
    hello: null,
  }
  contents.add(entry)
  port.onMessage.addListener((raw) => {
    const message = raw as ContentToBackground
    if (!isRecord(message) || message.kind !== 'page') {
      return
    }
    const result = readClientMessage(message.envelope)
    if (result.kind === 'ignored') {
      return
    }
    if (result.kind === 'ok' && result.envelope.type === 'editor:hello') {
      entry.editor = result.envelope.payload
      return
    }
    if (result.kind === 'incompatible' || (result.kind === 'ok' && result.envelope.type === 'client:hello')) {
      entry.hello = message.envelope
    }
    else if (result.kind === 'ok' && result.envelope.type === 'client:goodbye') {
      entry.hello = null
    }
    postToPanel(tabId, { kind: 'client', frameId: entry.frameId, documentId: entry.documentId, envelope: message.envelope })
  })
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    contents.delete(entry)
    postToPanel(tabId, { kind: 'frame-gone', frameId: entry.frameId, documentId: entry.documentId })
  })
  // Мост восстановлен после остановки service worker: попросим клиента представиться заново.
  if (panels.has(tabId)) {
    sendToContent(entry, createEnvelope('to-client', 'extension', 'ext:connect', {}))
  }
}

function broadcast(tabId: number, frameId: number | 'all', sessionId: string, type: string, payload: unknown, protocol?: number): void {
  const envelope = createEnvelope('to-client', sessionId || 'extension', type, payload, protocol)
  for (const entry of contents) {
    if (entry.tabId === tabId && (frameId === 'all' || entry.frameId === frameId)) {
      sendToContent(entry, envelope)
    }
  }
}

function sendToContent(entry: ContentEntry, envelope: BackgroundToContent['envelope']): void {
  try {
    entry.port.postMessage({ kind: 'to-page', envelope } satisfies BackgroundToContent)
  }
  catch {
    contents.delete(entry)
  }
}

function postToPanel(tabId: number, message: BackgroundToPanel): void {
  try {
    panels.get(tabId)?.postMessage(message)
  }
  catch {
    panels.delete(tabId)
  }
}

/**
 * Активирует уже открытый Configurator того же адреса и backend, сохраняя его вкладки и состояние;
 * иначе открывает настроенный адрес Configurator с входным маршрутом документа.
 */
async function openEditor(panel: chrome.runtime.Port, editorURL: string, request: DocumentOpenRequest): Promise<void> {
  const target = new URL(editorURL)
  const base = `${target.origin}${target.pathname}`.replace(/\/+$/, '')
  const candidate = [...contents].find(entry => entry.editor
    && entry.frameId === 0
    && entry.url.startsWith(base)
    && entry.editor.backendURL !== null
    && sameURL(entry.editor.backendURL, request.backendURL))
  try {
    if (candidate) {
      await chrome.tabs.update(candidate.tabId, { active: true })
      if (candidate.windowId !== null) {
        await chrome.windows.update(candidate.windowId, { focused: true })
      }
      sendToContent(candidate, createEnvelope('to-editor', 'extension', 'editor:open-document', request))
      panel.postMessage({ kind: 'editor-result', status: 'activated' } satisfies BackgroundToPanel)
      return
    }
    await chrome.tabs.create({ url: editorURL, active: true })
    panel.postMessage({ kind: 'editor-result', status: 'opened' } satisfies BackgroundToPanel)
  }
  catch (error) {
    panel.postMessage({ kind: 'editor-result', status: 'error', detail: error instanceof Error ? error.message : String(error) } satisfies BackgroundToPanel)
  }
}

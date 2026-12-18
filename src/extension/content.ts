import type { BackgroundToContent, ContentToBackground } from './messages'
import { readEditorCommand, readEnvelopeHeader, readExtensionCommand } from '../protocol/protocol'
import { CONTENT_PORT } from './messages'

/**
 * Мост между страницей (тот же window) и service worker. Порт открывается только после
 * первого сообщения клиента Endge DevTools или Configurator; прочие страницы не затрагиваются.
 */
let port: chrome.runtime.Port | null = null
let active = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) {
    return
  }
  const header = readEnvelopeHeader(event.data, 'to-extension')
  // Несовместимую версию протокола тоже передаём: панель объяснит несовместимость.
  if (header.kind === 'ignored') {
    return
  }
  active = true
  send({ kind: 'page', envelope: event.data })
})

function send(message: ContentToBackground): void {
  try {
    ensurePort().postMessage(message)
  }
  catch {
    port = null
  }
}

function ensurePort(): chrome.runtime.Port {
  if (port) {
    return port
  }
  const next = chrome.runtime.connect({ name: CONTENT_PORT })
  next.onMessage.addListener(message => deliver(message as BackgroundToContent))
  next.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    if (port === next) {
      port = null
    }
    // Service worker MV3 мог быть остановлен: восстанавливаем мост для уже активной страницы.
    if (active && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        try {
          ensurePort()
        }
        catch {}
      }, 500)
    }
  })
  port = next
  return next
}

function deliver(message: BackgroundToContent): void {
  if (!message || message.kind !== 'to-page') {
    return
  }
  const envelope = readExtensionCommand(message.envelope) ?? readEditorCommand(message.envelope)
  if (envelope) {
    window.postMessage(envelope, window.location.origin)
  }
}

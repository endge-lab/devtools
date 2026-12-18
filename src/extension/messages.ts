import type { DevtoolsEnvelope, DocumentOpenRequest, ExtensionCommands, ExtensionCommandType } from '../protocol/protocol'
import { isDocumentOpenRequest, isHttpURL, isRecord } from '../protocol/protocol'

// Внутренние сообщения расширения: панель <-> service worker <-> content script.
export const PANEL_PORT = 'endge-devtools-panel'
export const CONTENT_PORT = 'endge-devtools-content'

// Query-параметры входного маршрута Configurator «открыть документ».
export const EDITOR_QUERY = {
  type: 'endge-open-type',
  identity: 'endge-open-identity',
  backend: 'endge-backend',
  workspace: 'endge-workspace',
  facets: 'endge-facets',
} as const

export type PanelToBackground
  = | { kind: 'panel:init', tabId: number }
    | { kind: 'panel:command', frameId: number | 'all', sessionId: string, type: ExtensionCommandType, payload: ExtensionCommands[ExtensionCommandType] }
    | { kind: 'panel:open-editor', editorURL: string, request: DocumentOpenRequest }

export type BackgroundToPanel
  = | { kind: 'client', frameId: number, documentId: string | null, envelope: unknown }
    | { kind: 'frame-gone', frameId: number, documentId: string | null }
    | { kind: 'editor-result', status: 'activated' | 'opened' | 'error', detail?: string }

export interface ContentToBackground { kind: 'page', envelope: unknown }
export interface BackgroundToContent { kind: 'to-page', envelope: DevtoolsEnvelope }

const COMMAND_TYPES = new Set<string>([
  'ext:connect',
  'ext:disconnect',
  'domain:subscribe',
  'domain:unsubscribe',
  'inspector:start',
  'inspector:stop',
  'inspector:pick',
  'inspector:cancel-pick',
  'inspector:unpin',
])

export function readPanelMessage(value: unknown): PanelToBackground | null {
  if (!isRecord(value)) {
    return null
  }
  switch (value.kind) {
    case 'panel:init':
      return Number.isInteger(value.tabId) && (value.tabId as number) >= 0 ? value as PanelToBackground : null
    case 'panel:command':
      return (value.frameId === 'all' || (Number.isInteger(value.frameId) && (value.frameId as number) >= 0))
        && typeof value.sessionId === 'string'
        && value.sessionId.length <= 128
        && typeof value.type === 'string'
        && COMMAND_TYPES.has(value.type)
        && isRecord(value.payload)
        ? value as PanelToBackground
        : null
    case 'panel:open-editor':
      return isHttpURL(value.editorURL) && isDocumentOpenRequest(value.request) ? value as PanelToBackground : null
    default:
      return null
  }
}

/**
 * Строит адрес входного маршрута Configurator. Адрес редактора берётся только из явной настройки приложения.
 */
export function buildEditorURL(editorURL: string, request: DocumentOpenRequest): string {
  const url = new URL(editorURL)
  url.searchParams.set(EDITOR_QUERY.type, request.entityType)
  url.searchParams.set(EDITOR_QUERY.identity, request.identity)
  url.searchParams.set(EDITOR_QUERY.backend, request.backendURL)
  url.searchParams.set(EDITOR_QUERY.workspace, request.workspaceIdentity)
  if (Object.keys(request.facets).length > 0) {
    url.searchParams.set(EDITOR_QUERY.facets, JSON.stringify(request.facets))
  }
  return url.href
}

export function sameURL(left: string, right: string): boolean {
  return left.replace(/\/+$/, '') === right.replace(/\/+$/, '')
}

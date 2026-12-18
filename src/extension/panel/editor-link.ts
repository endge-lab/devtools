import type { DocumentOpenRequest, EditorMapping } from '../../protocol/protocol'
import type { FrameState } from './connection'
import { buildEditorURL, sameURL } from '../messages'

export type EditorLink = { url: string, request: DocumentOpenRequest } | { reason: string }

/**
 * Ссылка «Открыть в Endge» для документа приложения выбранного фрейма.
 */
export function editorLink(frame: FrameState | null, document: { entityType: string, identity: string } | null): EditorLink {
  if (!document) {
    return { reason: 'Документ не найден в загруженном домене приложения.' }
  }
  const editor = frame?.status?.editor
  if (!editor) {
    return { reason: 'Endge приложения ещё не готов.' }
  }
  if (!editor.backendURL) {
    return { reason: 'Приложение загружено не из Service Backend: адрес домена неизвестен.' }
  }
  if (!editor.workspaceIdentity) {
    return { reason: 'Workspace приложения неизвестен.' }
  }
  const mapping = findEditor(editor.editors, editor.backendURL)
  if (!mapping) {
    return editor.editors.length > 0
      ? { reason: `Configurator настроен для другого backend; приложение работает с ${editor.backendURL}.` }
      : { reason: 'Адрес Configurator не задан: добавьте VITE_ENDGE_SERVICE_CONFIGURATOR_URL в .env приложения и перезапустите его dev-сервер.' }
  }
  const request: DocumentOpenRequest = {
    entityType: document.entityType,
    identity: document.identity,
    backendURL: editor.backendURL,
    workspaceIdentity: editor.workspaceIdentity,
    facets: editor.facets,
  }
  return { url: buildEditorURL(mapping.url, request), request }
}

function findEditor(editors: EditorMapping[], backendURL: string): EditorMapping | null {
  return editors.find(item => item.backendUrl && sameURL(item.backendUrl, backendURL))
    ?? editors.find(item => !item.backendUrl)
    ?? null
}

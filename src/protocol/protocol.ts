import type { EncodedValue } from './value'
import { isEncodedValue } from './value'

/**
 * Read-only протокол между диагностическим клиентом страницы и расширением Endge DevTools.
 * Команды ограничены закрытым набором: нет eval, записи props, cookies, токенов или телеметрии.
 */
export const DEVTOOLS_CHANNEL = 'endge-devtools'
// v2: «Домен» передаётся деревом nodes (Composition IR + живые hosts) вместо hosts/compositions/scopes.
// v3: единое дерево — ленивые SFC-компоненты runtime, выбор узла, данные runtime по путям.
/**
 * Поколение протокола клиент ↔ расширение. Меняется только при несовместимых изменениях.
 *
 * Политика совместимости:
 * - добавление полей и новых типов сообщений/команд — без смены версии: получатель игнорирует
 *   неизвестные типы и поля, а отсутствующие у старой стороны поля заполняет значениями по умолчанию;
 * - несовместимое изменение (смысл или обязательная форма существующего сообщения) повышает
 *   `DEVTOOLS_PROTOCOL`; `DEVTOOLS_PROTOCOL_MIN` поднимается, только когда старое поколение
 *   больше не поддерживается;
 * - стороны принимают любую версию из диапазона и договариваются о меньшей общей:
 *   расширение отвечает клиенту на версии его hello, клиент — на версии последнего ext:connect.
 */
export const DEVTOOLS_PROTOCOL = 3
export const DEVTOOLS_PROTOCOL_MIN = 3
// Контракт с Configurator (`editor:hello`, `editor:open-document`) версионируется отдельно от панели.
export const EDITOR_PROTOCOL = 3

export type DevtoolsDirection = 'to-extension' | 'to-client' | 'to-editor'

export interface DevtoolsEnvelope<TType extends string = string, TPayload = unknown> {
  channel: typeof DEVTOOLS_CHANNEL
  protocol: number
  direction: DevtoolsDirection
  // Случайный id экземпляра клиента в одном документе; меняется после reload.
  sessionId: string
  type: TType
  payload: TPayload
}

export type EndgeLifecycleState = 'idle' | 'booting' | 'ready' | 'building' | 'resetting' | 'failed'

// Явное соответствие backend и Configurator, объявленное приложением.
export interface EditorMapping {
  url: string
  backendUrl?: string
}

// Контекст для перехода в Configurator из уже разрешённой конфигурации приложения.
export interface EditorContext {
  backendURL: string | null
  backendSource: 'domain-provider' | null
  workspaceIdentity: string | null
  facets: Record<string, string>
  editors: EditorMapping[]
}

export interface ClientCapabilities {
  domain: boolean
  inspector: boolean
  inspectorReason?: string
}

export interface ClientHello {
  clientVersion: string
  frame: { url: string, top: boolean, title: string }
  capabilities: ClientCapabilities
}

export interface ClientStatus {
  state: EndgeLifecycleState | 'unavailable'
  detail?: string
  editor: EditorContext | null
}

// Вид узла дерева «Домена»: построено по Composition IR с наложением живых runtime-hosts.
export type DomainNodeKind = 'composition' | 'scope' | 'runtime' | 'data' | 'resource' | 'group' | 'host'

export interface DomainNode {
  // Ключ узла в пределах снимка; parentKey задаёт дерево.
  key: string
  parentKey: string | null
  kind: DomainNodeKind
  // Тип для иконки и подписи: composition, component, store, vocab, query, filter, filter-view, stream, controller, scope, group…
  type: string
  identity: string
  // Отображаемое имя документа (displayName), а не identity.
  title: string
  // Имя runtime внутри Composition, если отличается от документа.
  subtitle: string | null
  // Статус host/scope; 'not-started' — объявлен в IR, но не запущен; null — у узла нет lifecycle.
  status: string | null
  hostId: string | null
  activation: 'startup' | 'manual' | null
  path: string | null
  createdAt: number | null
  // Документ, который можно открыть в Configurator.
  document: { entityType: string, identity: string } | null
  // Ключи узлов, из которых этот узел получает данные или триггеры (граф Composition IR).
  dependsOn: string[]
}

export interface DomainDestroyedHost {
  id: string
  type: string
  identity: string
  title: string
  subtitle: string | null
  removedAt: number
}

export interface DomainProjection {
  generatedAt: number
  workspace: { identity: string, displayName: string } | null
  facets: Array<{ facet: string, selection: string, facetName: string | null, selectionName: string | null }>
  nodes: DomainNode[]
  destroyed: DomainDestroyedHost[]
}

export interface InspectorState {
  active: boolean
  picking: boolean
  projection: 'lazy' | 'eager'
  nodes: number
  registrations: number
  registrationMs: number
  hint?: string
}

export interface NodeSummary {
  id: string
  component: string
  // displayName документа компонента.
  componentTitle: string | null
  // Подпись узла дерева: колонка ячейки, «Строка 3», тег элемента; для компонента — null.
  label: string | null
  kind: string
  tag: string
  exact: boolean
}

export interface NodePathItem {
  id: string
  kind: string
  tag: string
  componentIdentity: string
  componentTitle: string | null
}

export interface NodeBinding {
  key: string
  kind: 'literal' | 'expression'
  source: string | null
  reads: string[]
  value: EncodedValue
}

export interface NodeDetails extends NodeSummary {
  runtimeId: string
  host: { id: string, entityType: string, entityIdentity: string, title: string } | null
  componentIdentity: string
  calledComponentIdentity: string | null
  componentTag: string | null
  componentStack: string[]
  nodeId: string
  scope: string
  sourceRange: { start: number, end: number } | null
  path: NodePathItem[]
  componentProps: EncodedValue
  props: EncodedValue
  locals: EncodedValue
  bindings: NodeBinding[]
  iteration: { key: EncodedValue, index: EncodedValue } | null
  document: { entityType: string, identity: string, displayName: string | null } | null
  updatedAt: number
  // Компоненты от корня runtime до этого узла включительно: панель раскрывает по ним дерево.
  trail: string[]
}

// Узел дерева экземпляров: компонент, таблица с колонками и строками, ячейка и её содержимое.
export type InstanceKind = 'component' | 'table' | 'columns' | 'column' | 'row' | 'cell' | 'element' | 'value'

export const INSTANCE_KINDS: readonly InstanceKind[] = ['component', 'table', 'columns', 'column', 'row', 'cell', 'element', 'value']

// Смонтированный экземпляр в дереве runtime (только отрисованные).
export interface ComponentItem {
  id: string
  kind: InstanceKind
  identity: string
  title: string | null
  // Короткая подпись: значение ячейки, ключ колонки, число строк.
  subtitle: string | null
  // Ключ повтора (for, строка таблицы), если экземпляр создан в цикле.
  iterationKey: string | null
  hasChildren: boolean
}

export interface ComponentList {
  runtimeId: string
  parentId: string | null
  // Корневой компонент runtime: его props — входные props самого runtime.
  rootId: string | null
  items: ComponentItem[]
  omitted: number
  reason?: string
  // Пояснение к списку: например, сколько строк таблицы не отрисовано.
  note?: string
}

// Секция данных runtime: значение верхнего уровня, вложенные ветви догружаются по пути.
export interface HostSection {
  key: 'data' | 'inputs' | 'outputs'
  value: EncodedValue
}

export interface HostDetails {
  hostId: string
  revision: number
  sections: HostSection[]
  error?: string
}

// Секции узла, значения которых панель догружает по пути.
export type NodeValueSection = 'componentProps' | 'props' | 'locals' | 'bindings'

export const NODE_VALUE_SECTIONS: readonly NodeValueSection[] = ['componentProps', 'props', 'locals', 'bindings']

export interface NodeValue {
  requestId: number
  nodeId: string
  path: string[]
  value: EncodedValue | null
  error?: string
}

export interface HostValue {
  requestId: number
  hostId: string
  revision: number
  path: string[]
  value: EncodedValue | null
  error?: string
}

export interface InspectorSelection {
  node: NodeDetails | null
  reason?: 'removed' | 'stopped' | 'no-locator' | 'unpinned'
}

export interface DocumentOpenRequest {
  entityType: string
  identity: string
  backendURL: string
  workspaceIdentity: string
  facets: Record<string, string>
}

export interface EditorHello {
  backendURL: string | null
  workspaceIdentity: string | null
}

// Сообщения клиента страницы расширению.
export interface ClientMessages {
  'client:hello': ClientHello
  'client:status': ClientStatus
  'client:goodbye': Record<string, never>
  'domain:snapshot': { revision: number, domain: DomainProjection }
  // Клиент не смог собрать снимок: панель показывает причину вместо бесконечной загрузки.
  'domain:error': { revision: number, message: string }
  'inspector:state': InspectorState
  'inspector:hover': { node: NodeSummary | null }
  'inspector:selection': InspectorSelection
  'components:list': ComponentList
  // Короткое пояснение для пользователя: например, строка не отрисована.
  'inspector:notice': { message: string }
  // Смонтированные компоненты изменились: панель перезапрашивает раскрытые списки.
  'components:changed': Record<string, never>
  'host:details': HostDetails
  'host:value': HostValue
  // Ветвь значения узла по пути: ответ на `node:value`.
  'node:value': NodeValue
  'editor:hello': EditorHello
}

// Закрытый набор команд расширения клиенту страницы.
export interface ExtensionCommands {
  'ext:connect': Record<string, never>
  'ext:disconnect': Record<string, never>
  'domain:subscribe': Record<string, never>
  'domain:unsubscribe': Record<string, never>
  'inspector:start': { projection: 'lazy' | 'eager', pick: boolean }
  'inspector:stop': Record<string, never>
  'inspector:pick': Record<string, never>
  'inspector:cancel-pick': Record<string, never>
  'inspector:unpin': Record<string, never>
  'inspector:pin': { id: string }
  // Временная подсветка: экземпляр или объединение runtime (композиция и её компоненты).
  'inspector:highlight': { id: string | null, hostIds?: string[] }
  // Значение из входных props компонента (например, `rows/3`) → строка таблицы:
  // hover подсвечивает её на странице, select выбирает в дереве, leave снимает подсветку.
  'inspector:locate-value': { componentId: string, path: string[], mode: 'hover' | 'select' | 'leave' }
  // Постоянная подсветка выбранной композиции, пока не выбран экземпляр.
  'inspector:mark': { hostIds: string[], title: string | null }
  'components:list': { runtimeId: string, parentId: string | null }
  'host:select': { hostId: string | null }
  'host:value': { requestId: number, hostId: string, revision: number, path: string[], offset: number }
  // Ветвь props, локальных значений или привязок выбранного узла; path начинается с секции.
  'node:value': { requestId: number, nodeId: string, path: string[], offset: number }
}

// Команда Configurator открыть документ.
export interface EditorCommands {
  'editor:open-document': DocumentOpenRequest
}

export type ClientMessageType = keyof ClientMessages
export type ExtensionCommandType = keyof ExtensionCommands

export type ClientEnvelope = { [K in ClientMessageType]: DevtoolsEnvelope<K, ClientMessages[K]> }[ClientMessageType]
export type ExtensionEnvelope = { [K in ExtensionCommandType]: DevtoolsEnvelope<K, ExtensionCommands[K]> }[ExtensionCommandType]
export type EditorEnvelope = DevtoolsEnvelope<'editor:open-document', DocumentOpenRequest>

const MAX_ID = 128
const MAX_TEXT = 4_096
const MAX_LIST = 5_000

export function createEnvelope<TType extends string, TPayload>(
  direction: DevtoolsDirection,
  sessionId: string,
  type: TType,
  payload: TPayload,
  protocol?: number,
): DevtoolsEnvelope<TType, TPayload> {
  const [min, max] = protocolRange(direction, type)
  const version = protocol !== undefined && protocol >= min && protocol <= max ? protocol : max
  return { channel: DEVTOOLS_CHANNEL, protocol: version, direction, sessionId, type, payload }
}

/**
 * Версия, на которой говорить с собеседником: меньшая из его и своей, если она поддерживается.
 */
export function negotiateProtocol(peer: number): number | null {
  const version = Math.min(peer, DEVTOOLS_PROTOCOL)
  return Number.isInteger(version) && version >= DEVTOOLS_PROTOCOL_MIN ? version : null
}

function protocolRange(direction: DevtoolsDirection, type: unknown): [number, number] {
  return direction === 'to-editor' || type === 'editor:hello'
    ? [EDITOR_PROTOCOL, EDITOR_PROTOCOL]
    : [DEVTOOLS_PROTOCOL_MIN, DEVTOOLS_PROTOCOL]
}

export type EnvelopeReadResult<T>
  = | { kind: 'ok', envelope: T }
    | { kind: 'incompatible', protocol: number }
    | { kind: 'ignored' }

/**
 * Проверяет общий конверт: канал, направление, версию и тип из закрытого набора.
 */
export function readEnvelopeHeader(value: unknown, direction: DevtoolsDirection): EnvelopeReadResult<DevtoolsEnvelope> {
  if (!isRecord(value) || value.channel !== DEVTOOLS_CHANNEL || value.direction !== direction) {
    return { kind: 'ignored' }
  }
  if (typeof value.protocol !== 'number') {
    return { kind: 'ignored' }
  }
  const [min, max] = protocolRange(direction, value.type)
  if (value.protocol < min || value.protocol > max) {
    return { kind: 'incompatible', protocol: value.protocol }
  }
  if (!isId(value.sessionId) || typeof value.type !== 'string' || !isRecord(value.payload)) {
    return { kind: 'ignored' }
  }
  return { kind: 'ok', envelope: value as unknown as DevtoolsEnvelope }
}

/**
 * Валидирует команду расширения на стороне клиента страницы.
 */
export function readExtensionCommand(value: unknown): ExtensionEnvelope | null {
  const header = readEnvelopeHeader(value, 'to-client')
  if (header.kind !== 'ok') {
    return null
  }
  const { type, payload } = header.envelope
  switch (type) {
    case 'ext:connect':
    case 'ext:disconnect':
    case 'domain:subscribe':
    case 'domain:unsubscribe':
    case 'inspector:stop':
    case 'inspector:pick':
    case 'inspector:cancel-pick':
    case 'inspector:unpin':
      return header.envelope as ExtensionEnvelope
    case 'inspector:start':
      return isRecord(payload) && (payload.projection === 'lazy' || payload.projection === 'eager') && typeof payload.pick === 'boolean'
        ? header.envelope as ExtensionEnvelope
        : null
    case 'inspector:pin':
      return isRecord(payload) && isId(payload.id) ? header.envelope as ExtensionEnvelope : null
    case 'inspector:highlight':
      return isRecord(payload) && (payload.id === null || isId(payload.id)) && (payload.hostIds === undefined || isList(payload.hostIds, isId)) ? header.envelope as ExtensionEnvelope : null
    case 'inspector:locate-value':
      return isRecord(payload) && isId(payload.componentId) && isPath(payload.path) && ['hover', 'select', 'leave'].includes(payload.mode as string)
        ? header.envelope as ExtensionEnvelope
        : null
    case 'inspector:mark':
      return isRecord(payload) && isList(payload.hostIds, isId) && isNullableText(payload.title) ? header.envelope as ExtensionEnvelope : null
    case 'components:list':
      return isRecord(payload) && isId(payload.runtimeId) && (payload.parentId === null || isId(payload.parentId)) ? header.envelope as ExtensionEnvelope : null
    case 'host:select':
      return isRecord(payload) && (payload.hostId === null || isId(payload.hostId)) ? header.envelope as ExtensionEnvelope : null
    case 'host:value':
      return isRecord(payload) && isCount(payload.requestId) && isId(payload.hostId) && isCount(payload.revision) && isPath(payload.path) && isCount(payload.offset)
        ? header.envelope as ExtensionEnvelope
        : null
    case 'node:value':
      return isRecord(payload) && isCount(payload.requestId) && isId(payload.nodeId) && isPath(payload.path) && isCount(payload.offset)
        && NODE_VALUE_SECTIONS.includes(payload.path[0] as NodeValueSection)
        ? header.envelope as ExtensionEnvelope
        : null
    default:
      return null
  }
}

/**
 * Валидирует команду открытия документа на стороне Configurator.
 */
export function readEditorCommand(value: unknown): EditorEnvelope | null {
  const header = readEnvelopeHeader(value, 'to-editor')
  if (header.kind !== 'ok' || header.envelope.type !== 'editor:open-document') {
    return null
  }
  return isDocumentOpenRequest(header.envelope.payload) ? header.envelope as EditorEnvelope : null
}

/**
 * Валидирует сообщение клиента на стороне расширения.
 */
export function readClientMessage(value: unknown): EnvelopeReadResult<ClientEnvelope> {
  const header = readEnvelopeHeader(value, 'to-extension')
  if (header.kind !== 'ok') {
    return header
  }
  const { type, payload } = header.envelope
  const valid = (() => {
    switch (type) {
      case 'client:hello':
        return isClientHello(payload)
      case 'client:status':
        return isClientStatus(payload)
      case 'client:goodbye':
        return true
      case 'domain:snapshot':
        return isRecord(payload) && typeof payload.revision === 'number' && isDomainProjection(payload.domain)
      case 'components:list':
        return isComponentList(payload)
      case 'components:changed':
        return true
      case 'inspector:notice':
        return isRecord(payload) && isText(payload.message)
      case 'host:details':
        return isRecord(payload) && isId(payload.hostId) && isCount(payload.revision)
          && isList(payload.sections, item => isRecord(item) && ['data', 'inputs', 'outputs'].includes(item.key as string) && isEncodedValue(item.value))
          && (payload.error === undefined || isText(payload.error))
      case 'host:value':
        return isRecord(payload) && isCount(payload.requestId) && isId(payload.hostId) && isCount(payload.revision) && isPath(payload.path)
          && (payload.value === null || isEncodedValue(payload.value))
          && (payload.error === undefined || isText(payload.error))
      case 'node:value':
        return isRecord(payload) && isCount(payload.requestId) && isId(payload.nodeId) && isPath(payload.path)
          && (payload.value === null || isEncodedValue(payload.value))
          && (payload.error === undefined || isText(payload.error))
      case 'domain:error':
        return isRecord(payload) && typeof payload.revision === 'number' && isText(payload.message)
      case 'inspector:state':
        return isInspectorState(payload)
      case 'inspector:hover':
        return isRecord(payload) && (payload.node === null || isNodeSummary(payload.node))
      case 'inspector:selection':
        return isRecord(payload) && (payload.node === null || isNodeDetails(payload.node))
          && (payload.reason === undefined || ['removed', 'stopped', 'no-locator', 'unpinned'].includes(payload.reason as string))
      case 'editor:hello':
        return isRecord(payload) && isNullableText(payload.backendURL) && isNullableText(payload.workspaceIdentity)
      default:
        return false
    }
  })()
  return valid ? { kind: 'ok', envelope: normalizeClientEnvelope(header.envelope as ClientEnvelope) } : { kind: 'ignored' }
}

// Поля, добавленные позже: у клиента старой сборки их нет, панель получает значения по умолчанию.
function normalizeClientEnvelope(envelope: ClientEnvelope): ClientEnvelope {
  switch (envelope.type) {
    case 'components:list':
      return {
        ...envelope,
        payload: {
          ...envelope.payload,
          items: envelope.payload.items.map(item => ({
            ...item,
            kind: INSTANCE_KINDS.includes(item.kind) ? item.kind : 'component',
            subtitle: item.subtitle ?? null,
          })),
        },
      }
    case 'inspector:hover':
    case 'inspector:selection':
      return envelope.payload.node && envelope.payload.node.label === undefined
        ? { ...envelope, payload: { ...envelope.payload, node: { ...envelope.payload.node, label: null } } } as ClientEnvelope
        : envelope
    default:
      return envelope
  }
}

/**
 * Проверяет команду панели в service worker тем же валидатором, что клиент и content script.
 */
export function isExtensionCommand(type: unknown, payload: unknown): type is ExtensionCommandType {
  return typeof type === 'string'
    && readExtensionCommand(createEnvelope('to-client', 'extension', type, payload)) !== null
}

export function isDocumentOpenRequest(value: unknown): value is DocumentOpenRequest {
  return isRecord(value)
    && isId(value.entityType)
    && isText(value.identity)
    && isHttpURL(value.backendURL)
    && isText(value.workspaceIdentity)
    && isStringRecord(value.facets)
}

export function isHttpURL(value: unknown): value is string {
  if (!isText(value)) {
    return false
  }
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  }
  catch {
    return false
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isClientHello(value: unknown): value is ClientHello {
  return isRecord(value)
    && isText(value.clientVersion)
    && isRecord(value.frame)
    && typeof value.frame.url === 'string'
    && typeof value.frame.top === 'boolean'
    && typeof value.frame.title === 'string'
    && isRecord(value.capabilities)
    && typeof value.capabilities.domain === 'boolean'
    && typeof value.capabilities.inspector === 'boolean'
    && (value.capabilities.inspectorReason === undefined || isText(value.capabilities.inspectorReason))
}

function isClientStatus(value: unknown): value is ClientStatus {
  return isRecord(value)
    && ['idle', 'booting', 'ready', 'building', 'resetting', 'failed', 'unavailable'].includes(value.state as string)
    && (value.detail === undefined || isText(value.detail))
    && (value.editor === null || isEditorContext(value.editor))
}

function isEditorContext(value: unknown): value is EditorContext {
  return isRecord(value)
    && isNullableText(value.backendURL)
    && (value.backendSource === null || value.backendSource === 'domain-provider')
    && isNullableText(value.workspaceIdentity)
    && isStringRecord(value.facets)
    && Array.isArray(value.editors)
    && value.editors.length <= 32
    && value.editors.every(item => isRecord(item) && isHttpURL(item.url) && (item.backendUrl === undefined || isHttpURL(item.backendUrl)))
}

function isDomainProjection(value: unknown): value is DomainProjection {
  return isRecord(value)
    && typeof value.generatedAt === 'number'
    && (value.workspace === null || (isRecord(value.workspace) && isText(value.workspace.identity) && typeof value.workspace.displayName === 'string'))
    && isList(value.facets, isDomainFacet)
    && isList(value.nodes, isDomainNode)
    && isList(value.destroyed, isDestroyedHost)
}

function isDomainFacet(item: unknown): boolean {
  return isRecord(item)
    && isText(item.facet)
    && isText(item.selection)
    && isNullableText(item.facetName)
    && isNullableText(item.selectionName)
}

function isDomainNode(item: unknown): boolean {
  return isRecord(item)
    && isText(item.key)
    && isNullableText(item.parentKey)
    && ['composition', 'scope', 'runtime', 'data', 'resource', 'group', 'host'].includes(item.kind as string)
    && isText(item.type)
    && typeof item.identity === 'string'
    && typeof item.title === 'string'
    && isNullableText(item.subtitle)
    && isNullableText(item.status)
    && isNullableText(item.hostId)
    && (item.activation === null || item.activation === 'startup' || item.activation === 'manual')
    && isNullableText(item.path)
    && (item.createdAt === null || typeof item.createdAt === 'number')
    && (item.document === null || (isRecord(item.document) && isId(item.document.entityType) && isText(item.document.identity)))
    && isList(item.dependsOn, isText)
}

function isDestroyedHost(item: unknown): boolean {
  return isRecord(item)
    && isText(item.id)
    && isText(item.type)
    && typeof item.identity === 'string'
    && typeof item.title === 'string'
    && isNullableText(item.subtitle)
    && typeof item.removedAt === 'number'
}

function isComponentList(value: unknown): value is ComponentList {
  return isRecord(value)
    && isId(value.runtimeId)
    && (value.parentId === null || isId(value.parentId))
    && (value.rootId === null || isId(value.rootId))
    && isCount(value.omitted)
    && (value.reason === undefined || isText(value.reason))
    && (value.note === undefined || isText(value.note))
    && isList(value.items, item => isRecord(item)
      && isId(item.id)
      && (item.kind === undefined || typeof item.kind === 'string')
      && typeof item.identity === 'string'
      && isNullableText(item.title)
      && (item.subtitle === undefined || isNullableText(item.subtitle))
      && isNullableText(item.iterationKey)
      && typeof item.hasChildren === 'boolean')
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPath(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 32 && value.every(item => typeof item === 'string' && item.length <= 256)
}

function isInspectorState(value: unknown): value is InspectorState {
  return isRecord(value)
    && typeof value.active === 'boolean'
    && typeof value.picking === 'boolean'
    && (value.projection === 'lazy' || value.projection === 'eager')
    && typeof value.nodes === 'number'
    && typeof value.registrations === 'number'
    && typeof value.registrationMs === 'number'
    && (value.hint === undefined || isText(value.hint))
}

function isNodeSummary(value: unknown): value is NodeSummary {
  return isRecord(value)
    && isId(value.id)
    && typeof value.component === 'string'
    && isNullableText(value.componentTitle)
    && (value.label === undefined || isNullableText(value.label))
    && typeof value.kind === 'string'
    && typeof value.tag === 'string'
    && typeof value.exact === 'boolean'
}

function isNodeDetails(value: unknown): value is NodeDetails {
  return isNodeSummary(value)
    && isRecord(value)
    && typeof value.runtimeId === 'string'
    && (value.host === null || (isRecord(value.host) && typeof value.host.id === 'string' && typeof value.host.entityType === 'string' && typeof value.host.entityIdentity === 'string' && typeof value.host.title === 'string'))
    && typeof value.componentIdentity === 'string'
    && isNullableText(value.calledComponentIdentity)
    && isNullableText(value.componentTag)
    && isList(value.componentStack, item => typeof item === 'string')
    && typeof value.nodeId === 'string'
    && typeof value.scope === 'string'
    && (value.sourceRange === null || (isRecord(value.sourceRange) && typeof value.sourceRange.start === 'number' && typeof value.sourceRange.end === 'number'))
    && isList(value.path, item => isRecord(item) && isId(item.id) && typeof item.kind === 'string' && typeof item.tag === 'string' && typeof item.componentIdentity === 'string' && isNullableText(item.componentTitle))
    && isList(value.trail, isId)
    && isEncodedValue(value.componentProps)
    && isEncodedValue(value.props)
    && isEncodedValue(value.locals)
    && isList(value.bindings, item => isRecord(item)
      && typeof item.key === 'string'
      && (item.kind === 'literal' || item.kind === 'expression')
      && isNullableText(item.source)
      && isList(item.reads, read => typeof read === 'string')
      && isEncodedValue(item.value))
    && (value.iteration === null || (isRecord(value.iteration) && isEncodedValue(value.iteration.key) && isEncodedValue(value.iteration.index)))
    && (value.document === null || (isRecord(value.document) && isId(value.document.entityType) && isText(value.document.identity) && isNullableText(value.document.displayName)))
    && typeof value.updatedAt === 'number'
}

function isList<T>(value: unknown, check: (item: unknown) => item is T): value is T[]
function isList(value: unknown, check: (item: unknown) => boolean): boolean
function isList(value: unknown, check: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.length <= MAX_LIST && value.every(check)
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.keys(value).length <= 256 && Object.values(value).every(isText)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
}

function isNullableText(value: unknown): value is string | null {
  return value === null || isText(value)
}

import type { CompiledDocumentDescriptor, CompositionBindingValue, CompositionProgramPayload, CompositionRuntimeDescriptor, EndgeRuntimeSnapshot } from '@endge/core'
import type { DomainNode, DomainProjection, EditorContext, EditorMapping } from '../protocol/protocol'
import type { TitleResolver } from './entity-names'
import { Endge } from '@endge/core'
import { createTitleResolver } from './entity-names'

const DESTROYED_LIMIT = 20
const MAX_NODES = 4_000

type HostSnapshot = EndgeRuntimeSnapshot['hosts'][number]
type ScopeSnapshot = EndgeRuntimeSnapshot['scopes'][number]

// Тип представления host по entityType Core.
const HOST_TYPES: Record<string, string> = {
  'component-sfc': 'component',
}

// Тип документа Configurator для перехода «Открыть в Endge».
const DOCUMENT_TYPES: Record<string, string> = {
  'composition': 'composition',
  'component': 'component-sfc',
  'filter-view': 'component-sfc',
  'store': 'store',
  'vocab': 'vocab',
  'query': 'query',
  'filter': 'filter',
  'stream': 'stream',
  'simulation': 'simulation',
  'action': 'action',
  'page': 'page',
  'i18n': 'i18n-bundles',
  'style': 'style',
}

interface CompositionContext {
  host: HostSnapshot | null
  key: string
  payload: CompositionProgramPayload
  // Имя runtime или data alias -> ключ узла; источник рёбер графа.
  names: Map<string, string>
  scopes: ScopeSnapshot[]
}

class DomainTreeBuilder {
  private readonly _nodes: DomainNode[] = []
  private readonly _byKey = new Map<string, DomainNode>()
  private readonly _hosts: HostSnapshot[]
  private readonly _hostIds: Set<string>
  private readonly _children = new Map<string, HostSnapshot[]>()
  private readonly _placed = new Set<string>()

  public constructor(private readonly _snapshot: EndgeRuntimeSnapshot, private readonly _titles: TitleResolver) {
    this._hosts = [..._snapshot.hosts].sort((left, right) => Number(left.createdAt) - Number(right.createdAt))
    this._hostIds = new Set(this._hosts.map(host => host.id))
    for (const host of this._hosts) {
      if (host.parentId) {
        this._children.set(host.parentId, [...(this._children.get(host.parentId) ?? []), host])
      }
    }
  }

  public build(): DomainNode[] {
    for (const host of this._hosts) {
      if (!host.parentId || !this._hostIds.has(host.parentId)) {
        this._host(host, null, null)
      }
    }
    return this._nodes
  }

  private _host(host: HostSnapshot, parentKey: string | null, declared: CompositionRuntimeDescriptor | null): string | null {
    if (this._placed.has(host.id)) {
      return null
    }
    if (host.entityType === 'composition') {
      return this._composition(host, String(host.entityIdentity), parentKey, declared, new Set())
    }
    this._placed.add(host.id)
    const type = declared ? runtimeType(declared) : hostType(String(host.entityType))
    const identity = declared ? documentIdentity(declared) : String(host.entityIdentity)
    const key = `h:${host.id}`
    this._push({
      key,
      parentKey,
      kind: declared ? 'runtime' : 'host',
      type,
      identity,
      title: this._titles(type, identity) ?? (String(host.title ?? '') || identity),
      subtitle: declared?.name ?? readInstance(host.meta),
      status: String(host.status),
      hostId: host.id,
      activation: declared?.effectiveActivation?.mode ?? null,
      path: declared?.path ?? null,
      createdAt: Number(host.createdAt) || null,
      document: documentRef(type, identity),
      dependsOn: [],
    })
    this._restChildren(host, key)
    return key
  }

  private _composition(
    host: HostSnapshot | null,
    identity: string,
    parentKey: string | null,
    declared: CompositionRuntimeDescriptor | null,
    ancestors: Set<string>,
  ): string {
    if (host) {
      this._placed.add(host.id)
    }
    const key = host ? `h:${host.id}` : `${parentKey ?? ''}/rt:${declared?.path ?? identity}`
    this._push({
      key,
      parentKey,
      kind: 'composition',
      type: 'composition',
      identity,
      title: this._titles('composition', identity) ?? identity,
      subtitle: declared?.name ?? readInstance(host?.meta),
      status: host ? String(host.status) : 'not-started',
      hostId: host?.id ?? null,
      activation: declared?.effectiveActivation?.mode ?? null,
      path: declared?.path ?? null,
      createdAt: host ? Number(host.createdAt) || null : null,
      document: documentRef('composition', identity),
      dependsOn: [],
    })
    const payload = ancestors.has(identity) ? null : safe(() => Endge.program.getCompositionArtifact(identity)?.payload)
    if (payload) {
      const context: CompositionContext = {
        host,
        key,
        payload,
        names: new Map(),
        scopes: host ? this._snapshot.scopes.filter(scope => scope.ownerRuntimeId === host.id) : [],
      }
      // Нестандартный IR одной Composition не должен ломать весь снимок: остаются живые hosts.
      try {
        this._contents(context, 'scope_default', key, new Set(ancestors).add(identity))
        this._linkGraph(context)
      }
      catch (error) {
        console.warn(`[endge-devtools] Composition IR "${identity}" не разобран`, error)
      }
    }
    if (host) {
      this._restChildren(host, key)
    }
    return key
  }

  private _contents(context: CompositionContext, scopePath: string, parentKey: string, ancestors: Set<string>): void {
    const { payload } = context
    const groupKey = `${context.key}/scope:${scopePath}/data`
    let group = false
    const toGroup = (): string => {
      if (!group) {
        group = true
        this._push(emptyNode({ key: groupKey, parentKey, kind: 'group', type: 'group', title: 'Данные и ресурсы' }))
      }
      return groupKey
    }

    for (const data of list(payload.data).filter(item => (item.scopePath ?? 'scope_default') === scopePath)) {
      const name = data.path ?? data.name
      const type = data.kind === 'store' ? 'store' : 'vocab'
      const host = data.kind === 'store' ? this._storeHost(context, data.name, data.identity) : null
      const owned = host && host.parentId === context.host?.id
      if (owned) {
        this._placed.add(host.id)
      }
      const key = owned ? `h:${host.id}` : `${context.key}/data:${name}`
      this._push({
        ...emptyNode({ key, parentKey: toGroup(), kind: 'data', type, title: this._titles(type, data.identity) ?? data.identity }),
        identity: data.identity,
        subtitle: data.name,
        status: data.kind === 'store' ? (host ? String(host.status) : 'not-started') : null,
        hostId: host?.id ?? null,
        path: name,
        createdAt: host ? Number(host.createdAt) || null : null,
        document: documentRef(type, data.identity),
      })
      context.names.set(data.name, key)
      context.names.set(name, key)
    }

    for (const resource of list(payload.resources).filter(item => item.scopePath === scopePath)) {
      const type = resource.kind === 'operation-history' ? 'history' : resource.kind
      const identity = 'identity' in resource ? resource.identity : resource.name
      this._push({
        ...emptyNode({ key: `${context.key}/resource:${resource.path}`, parentKey: toGroup(), kind: 'resource', type, title: this._titles(type, identity) ?? identity }),
        identity,
        subtitle: resource.name,
        path: resource.path,
        document: documentRef(type, identity),
      })
    }

    for (const runtime of list(payload.runtimes).filter(item => item.scopePath === scopePath)) {
      const host = this._runtimeHost(context, runtime)
      const target = runtime.kind === 'stream' ? toGroup() : parentKey
      let key: string | null
      if (runtime.kind === 'composition') {
        key = this._composition(host, runtime.identity, target, runtime, ancestors)
      }
      else if (host) {
        key = this._host(host, target, runtime)
      }
      else {
        const type = runtimeType(runtime)
        const identity = documentIdentity(runtime)
        key = `${context.key}/rt:${runtime.path}`
        this._push({
          ...emptyNode({ key, parentKey: target, kind: 'runtime', type, title: this._titles(type, identity) ?? identity }),
          identity,
          subtitle: runtime.name,
          status: 'not-started',
          activation: runtime.effectiveActivation?.mode ?? null,
          path: runtime.path,
          document: documentRef(type, identity),
        })
      }
      if (key) {
        context.names.set(runtime.name, key)
        context.names.set(runtime.path, key)
      }
    }

    for (const scope of list(payload.scopes).filter(item => item.parentPath === scopePath)) {
      const key = `${context.key}/scope:${scope.path}`
      const live = context.scopes.find(item => item.path === scope.path || item.path.endsWith(`/${scope.path}`) || item.path.endsWith(`.${scope.path}`))
      this._push({
        ...emptyNode({ key, parentKey, kind: 'scope', type: 'scope', title: scope.name }),
        identity: scope.path,
        status: live ? String(live.state) : 'not-started',
        activation: scope.effectiveActivation?.mode ?? null,
        path: scope.path,
      })
      this._contents(context, scope.path, key, ancestors)
    }
  }

  // Рёбра графа Composition: узел-приёмник хранит ключи своих источников.
  private _linkGraph(context: CompositionContext): void {
    const { graph } = context.payload
    const link = (target: string, sources: string[]): void => {
      const node = this._byKey.get(this._resolve(context, target) ?? '')
      if (!node) {
        return
      }
      for (const source of sources) {
        const key = this._resolve(context, source)
        if (key && key !== node.key && !node.dependsOn.includes(key)) {
          node.dependsOn.push(key)
        }
      }
    }
    for (const input of list(graph?.inputs)) {
      link(input.targetRuntime, input.source ? bindingSources(input.source) : [])
    }
    for (const input of list(graph?.dataInputs)) {
      link(input.targetRuntime, [input.sourceData])
    }
    for (const update of list(graph?.updates)) {
      const source = update.source
      link(update.targetRuntime, !source ? [] : source.kind === 'runtime-output' ? [source.runtime] : source.kind === 'data' ? [source.data] : [])
    }
    for (const success of list(graph?.successes)) {
      link(success.targetRuntime, [success.sourceRuntime])
    }
    for (const publication of list(graph?.publications)) {
      link(publication.targetData, [publication.sourceRuntime])
    }
    for (const event of list(graph?.events)) {
      const effect = event.effect as unknown as Record<string, unknown> | undefined
      if (typeof effect?.data === 'string') {
        link(effect.data, [event.runtime])
      }
    }
    for (const runtime of list(context.payload.runtimes)) {
      for (const alias of runtime.dispatchTo ?? []) {
        link(alias, [runtime.name])
      }
      for (const [, source] of Object.entries(runtime.dataBindings ?? {})) {
        link(runtime.name, [source])
      }
    }
  }

  private _resolve(context: CompositionContext, name: string): string | null {
    return context.names.get(name) ?? context.names.get(name.split('.')[0]!) ?? null
  }

  private _runtimeHost(context: CompositionContext, runtime: CompositionRuntimeDescriptor): HostSnapshot | null {
    if (!context.host) {
      return null
    }
    return (this._children.get(context.host.id) ?? []).find(host => !this._placed.has(host.id)
      && readInstance(host.meta) === runtime.name
      && (typeof host.meta?.runtimePath !== 'string' || host.meta.runtimePath === runtime.path)) ?? null
  }

  // Store может принадлежать этой Composition или быть заимствован у предка.
  private _storeHost(context: CompositionContext, name: string, identity: string): HostSnapshot | null {
    const own = context.host
      ? (this._children.get(context.host.id) ?? []).find(host => host.entityType === 'store' && readInstance(host.meta) === name && !this._placed.has(host.id))
      : null
    return own ?? this._hosts.find(host => host.entityType === 'store' && host.entityIdentity === identity) ?? null
  }

  private _restChildren(host: HostSnapshot, parentKey: string): void {
    for (const child of this._children.get(host.id) ?? []) {
      this._host(child, parentKey, null)
    }
  }

  private _push(input: DomainNode): void {
    if (this._nodes.length >= MAX_NODES || this._byKey.has(input.key)) {
      return
    }
    // Протокол не принимает пустые строки в nullable-полях: нормализуем данные IR.
    const node: DomainNode = {
      ...input,
      identity: String(input.identity ?? ''),
      title: String(input.title || input.identity || input.type),
      subtitle: input.subtitle || null,
      status: input.status || null,
      hostId: input.hostId || null,
      path: input.path || null,
      activation: input.activation === 'startup' || input.activation === 'manual' ? input.activation : null,
      document: input.document?.identity ? input.document : null,
      type: input.type || 'data',
    }
    this._nodes.push(node)
    this._byKey.set(node.key, node)
  }
}

/**
 * Строит дерево «Домена» так же, как Runtime Widget Configurator: по Composition IR
 * с наложением статусов живых runtime-hosts. Наличие в IR не считается запуском:
 * объявленный, но не созданный runtime получает статус `not-started`.
 */
export function captureDomain(): DomainProjection {
  const snapshot = Endge.runtime.snapshot()
  const titles = createTitleResolver()
  const builder = new DomainTreeBuilder(snapshot, titles)
  const nodes = builder.build()
  const workspace = Endge.workspace.current
  const facetSelections = Endge.context.getFacetSelections()
  const documents = safe(() => Object.values(Endge.program.catalog.documents) as CompiledDocumentDescriptor[]) ?? []
  return {
    generatedAt: Date.now(),
    workspace: workspace ? { identity: workspace.identity, displayName: workspace.displayName || workspace.identity } : null,
    facets: Object.entries(facetSelections).map(([facet, selection]) => ({
      facet,
      selection,
      facetName: findName(documents, ['facet', 'facets'], facet),
      selectionName: documents.find(document => ['facet-document', 'facetDocuments'].includes(document.entityType)
        && document.facetIdentity === facet
        && document.identity === selection)?.displayName ?? null,
    })),
    nodes,
    destroyed: snapshot.deletedHosts.slice(-DESTROYED_LIMIT).map((host) => {
      const type = hostType(String(host.entityType))
      const identity = String(host.entityIdentity)
      return {
        id: host.id,
        type,
        identity,
        title: titles(type, identity) ?? (String(host.title ?? '') || identity),
        subtitle: null,
        removedAt: Number(host.removedAt) || 0,
      }
    }),
  }
}

function list<T>(value: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(value) ? value : []
}

function emptyNode(input: Pick<DomainNode, 'key' | 'parentKey' | 'kind' | 'type' | 'title'>): DomainNode {
  return {
    ...input,
    identity: '',
    subtitle: null,
    status: null,
    hostId: null,
    activation: null,
    path: null,
    createdAt: null,
    document: null,
    dependsOn: [],
  }
}

function bindingSources(binding: CompositionBindingValue): string[] {
  switch (binding.kind) {
    case 'output':
    case 'outputs':
    case 'runtime-metadata':
    case 'filter-fields':
      return [binding.runtime]
    case 'data':
    case 'data-view':
      return [binding.data]
    case 'store':
      return [binding.key]
    default:
      return []
  }
}

function runtimeType(runtime: CompositionRuntimeDescriptor): string {
  return runtime.kind
}

// Component и filter-view отображают SFC-документ, остальные runtime — свою identity.
function documentIdentity(runtime: CompositionRuntimeDescriptor): string {
  return (runtime.kind === 'component' || runtime.kind === 'filter-view') && runtime.componentIdentity
    ? runtime.componentIdentity
    : runtime.identity
}

function hostType(entityType: string): string {
  return HOST_TYPES[entityType] ?? entityType
}

function documentRef(type: string, identity: string): DomainNode['document'] {
  const entityType = DOCUMENT_TYPES[type]
  return entityType && identity ? { entityType, identity } : null
}

function readInstance(meta: Record<string, unknown> | null | undefined): string | null {
  const instance = meta?.instance
  return typeof instance === 'string' && instance ? instance : null
}

/**
 * Контекст перехода в Configurator: backend берётся из разрешённого domain provider приложения.
 */
export function captureEditorContext(editors: EditorMapping[]): EditorContext {
  const origin = readDomainOrigin()
  const workspaceIdentity = safe(() => Endge.context.getCurrentWorkspace()) ?? origin?.workspaceIdentity ?? null
  return {
    backendURL: origin?.backendURL ?? null,
    backendSource: origin ? 'domain-provider' : null,
    workspaceIdentity: workspaceIdentity || null,
    facets: { ...(safe(() => Endge.context.getFacetSelections()) ?? {}) },
    editors,
  }
}

/**
 * Документ SFC-компонента для перехода в Configurator: из загруженного Domain или Program catalog.
 */
export function findComponentDocument(identity: string, titles: TitleResolver = createTitleResolver()): { entityType: string, identity: string, displayName: string | null } | null {
  const displayName = titles('component', identity)
  const known = displayName !== null || Object.values(Endge.program.catalog.documents)
    .some(item => item.entityType === 'component-sfc' && item.identity === identity)
  return known ? { entityType: 'component-sfc', identity, displayName } : null
}

function readDomainOrigin(): { backendURL: string, workspaceIdentity: string } | null {
  const repository = safe(() => Endge.domainRepository) as { origin?: { backendURL?: unknown, workspaceIdentity?: unknown } | null } | null
  const origin = repository?.origin
  return origin && typeof origin.backendURL === 'string' && typeof origin.workspaceIdentity === 'string'
    ? { backendURL: origin.backendURL, workspaceIdentity: origin.workspaceIdentity }
    : null
}

function findName(documents: CompiledDocumentDescriptor[], entityTypes: string[], identity: string): string | null {
  return documents.find(document => entityTypes.includes(document.entityType) && document.identity === identity)?.displayName ?? null
}

function safe<T>(read: () => T): T | null {
  try {
    return read()
  }
  catch {
    return null
  }
}

import type { SFCRenderInspectionSession } from '@endge/core'
import type { NodeDetails, NodePathItem, NodeSummary } from '../protocol/protocol'
import type { TitleResolver } from './entity-names'
import { Endge } from '@endge/core'
import { encodeRecord, encodeValue } from '../protocol/value'
import { findComponentDocument } from './domain-projection'
import { createTitleResolver } from './entity-names'

const MAX_PATH = 64

/**
 * Лёгкая сводка узла для наведения: без проекции props.
 */
export function projectSummary(session: SFCRenderInspectionSession, id: string, exact: boolean): NodeSummary | null {
  const header = session.getNodeHeader(id)
  if (!header) {
    return null
  }
  const component = header.calledComponentIdentity ?? header.componentIdentity
  return {
    id,
    component,
    componentTitle: createTitleResolver()('component', component),
    kind: header.kind,
    tag: header.tag,
    exact,
  }
}

/**
 * Полная проекция только выбранного узла. Значения уже ограничены session Core, здесь лишь кодируются.
 */
export function projectDetails(session: SFCRenderInspectionSession, id: string, exact: boolean, trail: string[] = [id]): NodeDetails | null {
  const node = session.getNode(id)
  if (!node) {
    return null
  }
  const component = node.calledComponentIdentity ?? node.componentIdentity
  const meta = node.meta ?? {}
  const hasIteration = 'iterationKey' in meta || 'iterationIndex' in meta
  const titles = createTitleResolver()
  return {
    id,
    component,
    componentTitle: titles('component', component),
    kind: node.kind,
    tag: node.tag,
    exact,
    runtimeId: node.runtimeId,
    host: describeHost(node.runtimeId, titles),
    componentIdentity: node.componentIdentity,
    calledComponentIdentity: node.calledComponentIdentity ?? null,
    componentTag: node.componentTag ?? null,
    componentStack: [...node.componentStack],
    nodeId: node.nodeId,
    scope: node.scope,
    sourceRange: node.sourceRange ? { start: node.sourceRange.start, end: node.sourceRange.end } : null,
    path: projectPath(session, node.parentId, titles),
    componentProps: encodeRecord(node.componentProps),
    props: encodeRecord(node.props),
    locals: encodeRecord(node.locals),
    bindings: Object.entries(node.bindings).map(([key, binding]) => ({
      key,
      kind: binding.kind,
      source: binding.source ?? null,
      reads: [...binding.reads],
      value: encodeValue(binding.value),
    })),
    iteration: hasIteration ? { key: encodeValue(meta.iterationKey), index: encodeValue(meta.iterationIndex) } : null,
    document: safe(() => findComponentDocument(component, titles)),
    updatedAt: node.updatedAt,
    trail,
  }
}

function projectPath(session: SFCRenderInspectionSession, parentId: string | null, titles: TitleResolver): NodePathItem[] {
  const path: NodePathItem[] = []
  const visited = new Set<string>()
  let current = parentId
  while (current && !visited.has(current) && path.length < MAX_PATH) {
    visited.add(current)
    const header = session.getNodeHeader(current)
    if (!header) {
      break
    }
    const componentIdentity = header.calledComponentIdentity ?? header.componentIdentity
    path.unshift({
      id: header.id,
      kind: header.kind,
      tag: header.tag,
      componentIdentity,
      componentTitle: titles('component', componentIdentity),
    })
    current = header.parentId
  }
  return path
}

function describeHost(runtimeId: string, titles: TitleResolver): NodeDetails['host'] {
  const host = safe(() => Endge.runtime.getRuntimeHosts().find(item => item.id === runtimeId))
  if (!host) {
    return null
  }
  return {
    id: host.id,
    entityType: String(host.entityType),
    entityIdentity: String(host.entityIdentity),
    title: titles(host.entityType === 'component-sfc' ? 'component' : String(host.entityType), String(host.entityIdentity)) ?? String(host.title ?? ''),
  }
}

function safe<T>(read: () => T): T | null {
  try {
    return read() ?? null
  }
  catch {
    return null
  }
}

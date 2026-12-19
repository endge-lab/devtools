import type { SFCRenderInspectionNodeInput, SFCRenderInspectionSession } from '@endge/core'
import type { NodeDetails, NodePathItem, NodeSummary } from '../protocol/protocol'
import type { TitleResolver } from './entity-names'
import { Endge } from '@endge/core'
import { encodeLazy, encodeLazyRecord, encodeValue } from '../protocol/value'
import { findComponentDocument } from './domain-projection'
import { createTitleResolver } from './entity-names'

const MAX_PATH = 64
// Сколько уровней значений узла отправляется сразу; глубже — по запросу панели.
const DETAIL_LEVELS = 4

/**
 * Лёгкая сводка узла для наведения: без проекции props.
 */
export function projectSummary(session: SFCRenderInspectionSession, id: string, exact: boolean, label: string | null = null): NodeSummary | null {
  const header = session.getNodeHeader(id)
  if (!header) {
    return null
  }
  const component = header.calledComponentIdentity ?? header.componentIdentity
  return {
    id,
    component,
    componentTitle: createTitleResolver()('component', component),
    label,
    kind: header.kind,
    tag: header.tag,
    exact,
  }
}

export interface SyntheticProjection {
  id: string
  // Таблица, к которой относится строка или колонка.
  anchorId: string
  kind: 'row' | 'cell'
  label: string
  props: Record<string, unknown>
  locals: Record<string, unknown>
  iteration: { key: unknown, index: unknown } | null
  updatedAt: number
}

/**
 * Проекция строки, колонки или группы колонок таблицы: renderer их не регистрирует,
 * поэтому значения собираются из ячеек, а контекст берётся у таблицы.
 */
export function projectSyntheticDetails(session: SFCRenderInspectionSession, synthetic: SyntheticProjection, trail: string[]): NodeDetails | null {
  const base = projectDetails(session, synthetic.anchorId, true, trail)
  if (!base) {
    return null
  }
  return {
    ...base,
    id: synthetic.id,
    label: synthetic.label,
    kind: synthetic.kind,
    tag: synthetic.kind === 'row' ? 'Row' : 'Cell',
    path: [...base.path, { id: synthetic.anchorId, kind: base.kind, tag: base.tag, componentIdentity: base.component, componentTitle: base.componentTitle }],
    props: encodeLazyRecord(synthetic.props, DETAIL_LEVELS),
    locals: encodeLazyRecord(synthetic.locals, DETAIL_LEVELS),
    bindings: [],
    iteration: synthetic.iteration ? { key: encodeValue(synthetic.iteration.key), index: encodeValue(synthetic.iteration.index) } : null,
    updatedAt: synthetic.updatedAt,
  }
}

/**
 * Полная проекция только выбранного узла. Значения берутся из исходных данных узла (`raw`):
 * первые уровни целиком, глубже — ленивые ветви, которые панель догружает по `node:value`.
 * Без `raw` используется проекция session Core.
 */
export function projectDetails(
  session: SFCRenderInspectionSession,
  id: string,
  exact: boolean,
  trail: string[] = [id],
  label: string | null = null,
  raw: SFCRenderInspectionNodeInput | null = null,
): NodeDetails | null {
  const header = session.getNodeHeader(id)
  const node = header && raw ? { ...header, ...raw } : session.getNode(id)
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
    label,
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
    componentProps: encodeLazyRecord(node.componentProps, DETAIL_LEVELS),
    props: encodeLazyRecord(node.props, DETAIL_LEVELS),
    locals: encodeLazyRecord(node.locals, DETAIL_LEVELS),
    bindings: Object.entries(node.bindings).map(([key, binding]) => ({
      key,
      kind: binding.kind,
      source: binding.source ?? null,
      reads: [...binding.reads],
      value: encodeLazy(binding.value, DETAIL_LEVELS - 1),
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

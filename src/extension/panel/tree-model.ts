import type { ComponentItem, ComponentList, DomainNode, DomainProjection } from '../../protocol/protocol'
import type { DomainFocus, FocusRole } from './focus'
import { componentsKey } from './connection'

// Повторы одного компонента (ячейки, строки) от этого количества сворачиваются в группу.
const GROUP_THRESHOLD = 4

export type TreeNodeKind = 'domain' | 'component' | 'group' | 'info'

export interface TreeNode {
  key: string
  kind: TreeNodeKind
  title: string
  subtitle: string | null
  // Тип для иконки: composition, component, store…
  type: string
  status: string | null
  manual: boolean
  // Короткая метка справа от имени: ключ повтора или количество в группе.
  chip: string | null
  tip: string | null
  domain: DomainNode | null
  component: { runtimeId: string, item: ComponentItem } | null
  // Runtime строки: по нему строится цепочка и подсветка.
  runtimeId: string | null
  // Компонент, который подсвечивается на странице при наведении.
  highlightId: string | null
  // Список, который загружается при раскрытии.
  lazy: { runtimeId: string, parentId: string | null } | null
  expandable: boolean
  defaultOpen: boolean
  role: FocusRole | null
  children: TreeNode[]
}

export interface TreeInput {
  domain: DomainProjection
  components: Record<string, ComponentList>
  isOpen: (key: string, defaultOpen: boolean) => boolean
  focus: DomainFocus | null
}

const COMPONENT_RUNTIME_TYPES = new Set(['component', 'filter-view'])

export function isComponentRuntime(node: DomainNode): boolean {
  return Boolean(node.hostId) && COMPONENT_RUNTIME_TYPES.has(node.type)
}

/**
 * Единое дерево: домен по Composition IR и, под runtime компонентов, смонтированные SFC-экземпляры.
 */
export function buildTree(input: TreeInput): TreeNode[] {
  const byParent = new Map<string | null, DomainNode[]>()
  const keys = new Set(input.domain.nodes.map(node => node.key))
  for (const node of input.domain.nodes) {
    const parent = node.parentKey && keys.has(node.parentKey) ? node.parentKey : null
    byParent.set(parent, [...(byParent.get(parent) ?? []), node])
  }

  const domainNode = (node: DomainNode, depth: number): TreeNode => {
    const key = `d:${node.key}`
    const componentRuntime = isComponentRuntime(node)
    const domainChildren = byParent.get(node.key) ?? []
    const defaultOpen = depth < 2 && node.kind !== 'group' && !componentRuntime
    const tree: TreeNode = {
      key,
      kind: 'domain',
      title: node.title,
      subtitle: node.subtitle && node.subtitle !== node.title ? node.subtitle : null,
      type: node.type,
      status: node.status,
      manual: node.activation === 'manual',
      chip: null,
      tip: null,
      domain: node,
      component: null,
      runtimeId: node.hostId,
      highlightId: componentRuntime && node.hostId ? rootComponent(input.components, node.hostId) : null,
      lazy: componentRuntime && node.hostId ? { runtimeId: node.hostId, parentId: null } : null,
      expandable: domainChildren.length > 0 || componentRuntime,
      defaultOpen,
      role: input.focus?.roles.get(node.key) ?? null,
      children: domainChildren.map(child => domainNode(child, depth + 1)),
    }
    if (tree.lazy) {
      tree.children.push(...componentChildren(input, tree.lazy.runtimeId, null, input.isOpen(key, defaultOpen)))
    }
    return tree
  }

  return (byParent.get(null) ?? []).map(node => domainNode(node, 0))
}

function componentChildren(input: TreeInput, runtimeId: string, parentId: string | null, open: boolean): TreeNode[] {
  const list = input.components[componentsKey(runtimeId, parentId)]
  if (!list) {
    return open ? [info(`${runtimeId}|${parentId ?? ''}|loading`, 'Загрузка компонентов…')] : []
  }
  const counts = new Map<string, number>()
  for (const item of list.items) {
    counts.set(item.identity, (counts.get(item.identity) ?? 0) + 1)
  }
  const result: TreeNode[] = []
  const groups = new Map<string, TreeNode>()
  list.items.forEach((item) => {
    if ((counts.get(item.identity) ?? 0) < GROUP_THRESHOLD) {
      result.push(componentNode(input, runtimeId, item, false))
      return
    }
    let group = groups.get(item.identity)
    if (!group) {
      const title = item.title ?? item.identity
      group = {
        key: `g:${runtimeId}|${parentId ?? ''}|${item.identity}`,
        kind: 'group',
        title,
        subtitle: null,
        type: 'component',
        status: null,
        manual: false,
        chip: `×${counts.get(item.identity)}`,
        tip: `${counts.get(item.identity)} экземпляров компонента «${title}» (строки, повторы)`,
        domain: null,
        component: null,
        runtimeId,
        highlightId: null,
        lazy: null,
        expandable: true,
        defaultOpen: false,
        role: null,
        children: [],
      }
      groups.set(item.identity, group)
      result.push(group)
    }
    group.children.push(componentNode(input, runtimeId, item, true))
  })
  if (list.reason && list.items.length === 0) {
    result.push(info(`${runtimeId}|${parentId ?? ''}|reason`, list.reason))
  }
  else if (list.items.length === 0) {
    result.push(info(`${runtimeId}|${parentId ?? ''}|empty`, 'Нет вложенных компонентов на странице'))
  }
  if (list.omitted > 0) {
    result.push(info(`${runtimeId}|${parentId ?? ''}|omitted`, `Ещё ${list.omitted} не показано`))
  }
  return result
}

function componentNode(input: TreeInput, runtimeId: string, item: ComponentItem, inGroup: boolean): TreeNode {
  const key = `c:${item.id}`
  const title = item.title ?? item.identity
  return {
    key,
    kind: 'component',
    title: inGroup && item.iterationKey ? item.iterationKey : title,
    subtitle: null,
    type: 'component',
    status: null,
    manual: false,
    chip: !inGroup && item.iterationKey ? item.iterationKey : null,
    tip: `${title}\n${item.identity}${item.iterationKey ? `\nключ повтора: ${item.iterationKey}` : ''}`,
    domain: null,
    component: { runtimeId, item },
    runtimeId,
    highlightId: item.id,
    lazy: item.hasChildren ? { runtimeId, parentId: item.id } : null,
    expandable: item.hasChildren,
    defaultOpen: false,
    role: null,
    children: item.hasChildren ? componentChildren(input, runtimeId, item.id, input.isOpen(key, false)) : [],
  }
}

function info(key: string, title: string): TreeNode {
  return {
    key: `i:${key}`,
    kind: 'info',
    title,
    subtitle: null,
    type: 'info',
    status: null,
    manual: false,
    chip: null,
    tip: null,
    domain: null,
    component: null,
    runtimeId: null,
    highlightId: null,
    lazy: null,
    expandable: false,
    defaultOpen: false,
    role: null,
    children: [],
  }
}

function rootComponent(components: Record<string, ComponentList>, runtimeId: string): string | null {
  return components[componentsKey(runtimeId, null)]?.rootId ?? null
}

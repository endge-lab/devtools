import type { DomainNode } from '../../protocol/protocol'

// Роль узла в цепочке выбранного элемента.
export type FocusRole = 'selected' | 'inside' | 'upstream' | 'downstream' | 'ancestor'

export interface DomainFocus {
  targetKey: string
  roles: Map<string, FocusRole>
}

/**
 * Цепочка выбранного в инспекторе элемента: его runtime, источники данных и триггеров (вверх по графу),
 * зависимые от него узлы (вниз по графу) и предки для контекста.
 */
export function computeFocus(nodes: DomainNode[], runtimeId: string | null): DomainFocus | null {
  if (!runtimeId) {
    return null
  }
  const target = nodes.find(node => node.hostId === runtimeId)
  if (!target) {
    return null
  }
  const byKey = new Map(nodes.map(node => [node.key, node]))
  const dependents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  for (const node of nodes) {
    for (const source of node.dependsOn) {
      dependents.set(source, [...(dependents.get(source) ?? []), node.key])
    }
    if (node.parentKey) {
      children.set(node.parentKey, [...(children.get(node.parentKey) ?? []), node.key])
    }
  }
  const roles = new Map<string, FocusRole>([[target.key, 'selected']])
  const walk = (start: string, next: (key: string) => string[], role: FocusRole): void => {
    const queue = [...next(start)]
    while (queue.length) {
      const key = queue.shift()!
      if (roles.has(key) || !byKey.has(key)) {
        continue
      }
      roles.set(key, role)
      queue.push(...next(key))
    }
  }
  walk(target.key, key => children.get(key) ?? [], 'inside')
  walk(target.key, key => byKey.get(key)?.dependsOn ?? [], 'upstream')
  walk(target.key, key => dependents.get(key) ?? [], 'downstream')
  for (const key of [...roles.keys()]) {
    let parent = byKey.get(key)?.parentKey ?? null
    while (parent && !roles.has(parent)) {
      roles.set(parent, 'ancestor')
      parent = byKey.get(parent)?.parentKey ?? null
    }
  }
  return { targetKey: target.key, roles }
}

export const FOCUS_LABELS: Record<FocusRole, string> = {
  selected: 'Runtime выбранного элемента',
  inside: 'Внутри выбранного runtime',
  upstream: 'Источник: передаёт данные или запускает выбранный runtime',
  downstream: 'Зависит от выбранного runtime',
  ancestor: 'Контейнер',
}

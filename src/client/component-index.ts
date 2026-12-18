import type { SFCRenderInspectionNodeInput } from '@endge/core'
import type { ComponentItem, ComponentList } from '../protocol/protocol'
import type { TitleResolver } from './entity-names'

const MAX_ITEMS = 500
// Поиск вложенных компонентов ограничен: большая таблица не должна блокировать кадр.
const MAX_SCAN = 20_000

interface Entry {
  id: string
  parentId: string | null
  runtimeId: string
  kind: string
  identity: string
  iterationKey: string | null
}

/**
 * Лёгкий индекс смонтированных узлов SFC-сессии: только связи и идентичность, без проекции значений.
 * Заполняется тем же sink, что и session, поэтому повторяет её жизненный цикл.
 */
export class ComponentIndex {
  private readonly _entries = new Map<string, Entry>()
  private readonly _children = new Map<string, Set<string>>()
  private readonly _roots = new Map<string, Set<string>>()

  public register(id: string, input: SFCRenderInspectionNodeInput): void {
    const previous = this._entries.get(id)
    if (previous) {
      this._unlink(previous)
    }
    const entry: Entry = {
      id,
      parentId: input.parentId,
      runtimeId: input.runtimeId,
      kind: input.kind,
      identity: input.kind === 'component' ? input.componentIdentity : input.calledComponentIdentity ?? input.componentIdentity,
      iterationKey: readKey(input.meta?.iterationKey),
    }
    this._entries.set(id, entry)
    this._link(entry)
  }

  public unregister(id: string): void {
    const pending = [id]
    while (pending.length) {
      const current = pending.pop()!
      const entry = this._entries.get(current)
      pending.push(...(this._children.get(current) ?? []))
      this._children.delete(current)
      if (entry) {
        this._unlink(entry)
        this._entries.delete(current)
      }
    }
  }

  public clearRuntime(runtimeId: string): void {
    for (const id of [...(this._roots.get(runtimeId) ?? [])]) {
      this.unregister(id)
    }
  }

  public clear(): void {
    this._entries.clear()
    this._children.clear()
    this._roots.clear()
  }

  public has(id: string): boolean {
    return this._entries.has(id)
  }

  /**
   * Ближайший компонент, которому принадлежит узел (сам узел, если это компонент).
   */
  public nearestComponent(id: string): string | null {
    let current = this._entries.get(id)
    while (current) {
      if (current.kind === 'component') {
        return current.id
      }
      current = current.parentId ? this._entries.get(current.parentId) : undefined
    }
    return null
  }

  /**
   * Цепочка компонентов от корня runtime до компонента включительно.
   */
  public trail(componentId: string): string[] {
    const trail: string[] = []
    let current = this._entries.get(componentId)
    while (current) {
      if (current.kind === 'component') {
        trail.unshift(current.id)
      }
      current = current.parentId ? this._entries.get(current.parentId) : undefined
    }
    return trail
  }

  public runtimeOf(id: string): string | null {
    return this._entries.get(id)?.runtimeId ?? null
  }

  /**
   * Корневой компонент runtime: граница SFC самого runtime.
   */
  public rootComponent(runtimeId: string): string | null {
    for (const id of this._roots.get(runtimeId) ?? []) {
      if (this._entries.get(id)?.kind === 'component') {
        return id
      }
    }
    return null
  }

  /**
   * Ближайшие вложенные компоненты: для runtime — внутри его корневого компонента.
   */
  public list(runtimeId: string, parentId: string | null, titles: TitleResolver): ComponentList {
    const rootId = this.rootComponent(runtimeId)
    const start = parentId ?? rootId
    const items: ComponentItem[] = []
    let omitted = 0
    const found = start
      ? this._nearestComponents(start)
      : [...(this._roots.get(runtimeId) ?? [])].flatMap(id => this._entries.get(id)?.kind === 'component' ? [id] : this._nearestComponents(id))
    for (const id of found) {
      if (items.length >= MAX_ITEMS) {
        omitted += 1
        continue
      }
      const entry = this._entries.get(id)!
      items.push({
        id,
        identity: entry.identity,
        title: titles('component', entry.identity),
        iterationKey: this._iterationKey(entry),
        hasChildren: this._nearestComponents(id, 1, 2_000).length > 0,
      })
    }
    return { runtimeId, parentId, rootId, items, omitted }
  }

  /**
   * Элементы DOM первого уровня внутри компонента: по ним строится подсветка.
   */
  public firstElements(componentId: string, limit = 200): string[] {
    const result: string[] = []
    const stack = [...(this._children.get(componentId) ?? [])].reverse()
    while (stack.length && result.length < limit) {
      const id = stack.pop()!
      const entry = this._entries.get(id)
      if (entry?.kind === 'element') {
        result.push(id)
        continue
      }
      stack.push(...[...(this._children.get(id) ?? [])].reverse())
    }
    return result
  }

  // Обход в порядке отрисовки до первого компонента в каждой ветви.
  private _nearestComponents(startId: string, limit = Infinity, maxScan = MAX_SCAN): string[] {
    const result: string[] = []
    const stack = [...(this._children.get(startId) ?? [])].reverse()
    let scanned = 0
    while (stack.length && result.length < limit && scanned < maxScan) {
      const id = stack.pop()!
      scanned += 1
      const entry = this._entries.get(id)
      if (!entry) {
        continue
      }
      if (entry.kind === 'component') {
        result.push(id)
        continue
      }
      stack.push(...[...(this._children.get(id) ?? [])].reverse())
    }
    return result
  }

  // Ключ повтора хранится на элементе цикла; компонент наследует ближайший.
  private _iterationKey(entry: Entry): string | null {
    let current: Entry | undefined = entry
    while (current) {
      if (current.iterationKey !== null) {
        return current.iterationKey
      }
      current = current.parentId ? this._entries.get(current.parentId) : undefined
      if (current?.kind === 'component') {
        return null
      }
    }
    return null
  }

  private _link(entry: Entry): void {
    if (entry.parentId) {
      let set = this._children.get(entry.parentId)
      if (!set) {
        set = new Set()
        this._children.set(entry.parentId, set)
      }
      set.add(entry.id)
    }
    else {
      let set = this._roots.get(entry.runtimeId)
      if (!set) {
        set = new Set()
        this._roots.set(entry.runtimeId, set)
      }
      set.add(entry.id)
    }
  }

  private _unlink(entry: Entry): void {
    if (entry.parentId) {
      this._children.get(entry.parentId)?.delete(entry.id)
    }
    else {
      this._roots.get(entry.runtimeId)?.delete(entry.id)
    }
  }
}

function readKey(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).slice(0, 120)
  }
  return null
}

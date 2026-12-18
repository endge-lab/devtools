import type { SFCRenderInspectionAttachment, SFCRenderInspectionSessionLike } from '@endge/core'
import type { ComponentList, InspectorSelection, InspectorState, NodeSummary } from '../protocol/protocol'
import { Endge, SFCRenderInspectionSession } from '@endge/core'
import { ComponentIndex } from './component-index'
import { createTitleResolver } from './entity-names'
import { projectDetails, projectSummary } from './node-projection'
import { InspectorOverlay } from './overlay'

const LOCATOR_ATTRIBUTE = 'data-endge-inspect-id'
const STATE_INTERVAL_MS = 500
const COMPONENTS_CHANGED_MS = 400

export interface InspectorCallbacks {
  state: (state: InspectorState) => void
  hover: (node: NodeSummary | null) => void
  selection: (selection: InspectorSelection) => void
  components: (list: ComponentList) => void
  componentsChanged: () => void
}

// Цель инспекции — экземпляр компонента; exact=false, если элемент под курсором не размечен.
interface Target {
  id: string
  exact: boolean
}

/**
 * Инспекция SFC-компонентов поверх сессии Core.
 * Сессия включается лениво (раскрытие компонентов, выбор на странице) и при остановке
 * снимает session, DOM-разметку, overlay и обработчики.
 */
export class ElementInspector {
  private readonly _index = new ComponentIndex()
  private _session: SFCRenderInspectionSession | null = null
  private _detach: VoidFunction | null = null
  private _unsubscribe: VoidFunction | null = null
  private _overlay: InspectorOverlay | null = null
  private _projection: 'lazy' | 'eager' = 'lazy'
  private _picking = false
  private _path: EventTarget[] = []
  private _hover: Target | null = null
  private _highlight: string | null = null
  private _pinned: (Target & { revision: number, updatedAt: number }) | null = null
  private _frame = 0
  private _stateTimer: ReturnType<typeof setTimeout> | null = null
  private _changedTimer: ReturnType<typeof setTimeout> | null = null
  private _registrations = 0
  private _registrationMs = 0
  private _hint: string | undefined

  public constructor(private readonly _callbacks: InspectorCallbacks) {}

  /**
   * Причина недоступности инспекции в подключённой версии Core.
   */
  public static unsupportedReason(): string | null {
    // Модули Endge читаются только после boot, иначе клиент сконфигурирует federation раньше приложения.
    if (Endge.state !== 'ready') {
      return 'Endge Runtime ещё не запущен.'
    }
    try {
      return readAttachment()
        ? null
        : 'Подключённый @endge/core не поддерживает фоновую SFC-инспекцию; нужен @endge/core ≥ 2.8.0-dev.87.'
    }
    catch {
      return 'Endge Runtime ещё не настроен.'
    }
  }

  public get active(): boolean {
    return this._session !== null
  }

  public start(projection: 'lazy' | 'eager', pick: boolean): void {
    if (!this._session || this._projection !== projection) {
      this._activate(projection)
    }
    if (pick) {
      this.pick()
    }
    this._emitState()
  }

  public stop(notify = true): void {
    if (!this._session) {
      return
    }
    this._setPicking(false)
    window.removeEventListener('scroll', this._onViewportChange, { capture: true })
    window.removeEventListener('resize', this._onViewportChange)
    if (this._frame) {
      cancelAnimationFrame(this._frame)
      this._frame = 0
    }
    for (const timer of [this._stateTimer, this._changedTimer]) {
      if (timer) {
        clearTimeout(timer)
      }
    }
    this._stateTimer = null
    this._changedTimer = null
    this._detach?.()
    this._detach = null
    this._unsubscribe?.()
    this._unsubscribe = null
    this._session.clear()
    this._session = null
    this._index.clear()
    this._overlay?.destroy()
    this._overlay = null
    this._hover = null
    this._highlight = null
    this._pinned = null
    this._path = []
    if (notify) {
      this._callbacks.hover(null)
      this._callbacks.selection({ node: null, reason: 'stopped' })
      this._emitState()
    }
  }

  public pick(): void {
    if (!this._session) {
      return
    }
    this._setPicking(true)
    this._emitState()
  }

  public cancelPick(): void {
    if (!this._picking) {
      return
    }
    this._setPicking(false)
    this._hover = null
    this._callbacks.hover(null)
    this._renderOverlay()
    this._emitState()
  }

  public unpin(): void {
    if (!this._pinned) {
      return
    }
    this._pinned = null
    this._callbacks.selection({ node: null, reason: 'unpinned' })
    this._renderOverlay()
  }

  /**
   * Вложенные компоненты runtime или компонента. Первый запрос включает сессию:
   * узлы появятся после перерисовки, о чём сообщит `componentsChanged`.
   */
  public listComponents(runtimeId: string, parentId: string | null): void {
    if (!this._ensureActive()) {
      this._callbacks.components({ runtimeId, parentId, rootId: null, items: [], omitted: 0, reason: this._hint ?? 'Инспекция недоступна' })
      return
    }
    this._callbacks.components(this._index.list(runtimeId, parentId, createTitleResolver()))
  }

  /**
   * Выбор компонента из дерева панели.
   */
  public pinId(id: string): void {
    if (!this._ensureActive()) {
      return
    }
    if (!this._index.has(id)) {
      this._pinned = null
      this._callbacks.selection({ node: null, reason: 'removed' })
      return
    }
    this._pin({ id, exact: true }, false)
    this._renderOverlay()
  }

  /**
   * Временная подсветка компонента при наведении на строку дерева.
   */
  public highlight(id: string | null): void {
    this._highlight = id && this._index.has(id) ? id : null
    this._renderOverlay()
  }

  private _ensureActive(): boolean {
    if (!this._session) {
      this._activate(this._projection)
      this._emitState()
    }
    return this._session !== null
  }

  private _activate(projection: 'lazy' | 'eager'): void {
    this.stop(false)
    const attachment = readAttachment()
    if (!attachment) {
      this._hint = ElementInspector.unsupportedReason() ?? undefined
      return
    }
    this._projection = projection
    this._registrations = 0
    this._registrationMs = 0
    this._hint = undefined
    const session = new SFCRenderInspectionSession({ projection })
    this._session = session
    this._unsubscribe = session.subscribe(() => {
      this._schedule()
      this._scheduleComponentsChanged()
    })
    this._detach = attachment.attach(this._createSink(session))
    this._overlay = new InspectorOverlay()
    window.addEventListener('scroll', this._onViewportChange, { capture: true, passive: true })
    window.addEventListener('resize', this._onViewportChange, { passive: true })
    // Подсказка о renderer без поддержки фоновой session появится, если узлы так и не зарегистрируются.
    setTimeout(() => {
      if (this._session === session && session.size === 0 && Endge.runtime.getRuntimeHosts().some(host => host.entityType === 'component-sfc')) {
        this._hint = 'SFC-узлы не зарегистрированы: renderer приложения не читает фоновую session (нужен @endge/ui-vue ≥ 3.5.0-dev.105).'
        this._emitState()
      }
    }, 1_500)
  }

  private _setPicking(value: boolean): void {
    if (this._picking === value) {
      return
    }
    this._picking = value
    const listeners: Array<[EventTarget, string, EventListener]> = [
      [window, 'pointermove', this._onPointerMove as EventListener],
      [window, 'click', this._onClick as EventListener],
      [window, 'keydown', this._onKeyDown as EventListener],
      [document, 'mouseleave', this._onPointerLeave],
      ...(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu'] as const)
        .map(type => [window, type, this._swallow] as [EventTarget, string, EventListener]),
    ]
    for (const [target, type, listener] of listeners) {
      if (value) {
        target.addEventListener(type, listener, { capture: true })
      }
      else {
        target.removeEventListener(type, listener, { capture: true })
      }
    }
  }

  private readonly _onPointerMove = (event: PointerEvent): void => {
    this._path = event.composedPath()
    this._schedule()
  }

  private readonly _onPointerLeave = (): void => {
    this._path = []
    this._schedule()
  }

  private readonly _onClick = (event: MouseEvent): void => {
    swallowEvent(event)
    const target = this._locate(event.composedPath())
    this._setPicking(false)
    this._hover = null
    this._callbacks.hover(null)
    if (!target) {
      this._pinned = null
      this._callbacks.selection({ node: null, reason: 'no-locator' })
    }
    else {
      this._pin(target, true)
    }
    this._renderOverlay()
    this._emitState()
  }

  private readonly _onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      swallowEvent(event)
      this.cancelPick()
    }
  }

  private readonly _swallow = (event: Event): void => {
    swallowEvent(event)
  }

  private readonly _onViewportChange = (): void => {
    this._schedule()
  }

  private _schedule(): void {
    if (!this._frame && this._session) {
      this._frame = requestAnimationFrame(() => {
        this._frame = 0
        this._flush()
      })
    }
  }

  private _scheduleComponentsChanged(): void {
    if (!this._changedTimer) {
      this._changedTimer = setTimeout(() => {
        this._changedTimer = null
        this._callbacks.componentsChanged()
      }, COMPONENTS_CHANGED_MS)
    }
  }

  // Не чаще кадра: сравнение id и ревизии узла, отправка только изменившихся данных.
  private _flush(): void {
    const session = this._session
    if (!session) {
      return
    }
    if (this._picking) {
      const located = this._locate(this._path)
      if (located?.id !== this._hover?.id || located?.exact !== this._hover?.exact) {
        this._callbacks.hover(located ? projectSummary(session, located.id, located.exact) : null)
      }
      this._hover = located
    }
    if (this._highlight && !this._index.has(this._highlight)) {
      this._highlight = null
    }
    if (this._pinned) {
      const header = session.getNodeHeader(this._pinned.id)
      if (!header) {
        this._pinned = null
        this._callbacks.selection({ node: null, reason: 'removed' })
      }
      else if (header.revision !== this._pinned.revision || header.updatedAt !== this._pinned.updatedAt) {
        this._pinned.revision = header.revision
        this._pinned.updatedAt = header.updatedAt
        this._callbacks.selection({ node: projectDetails(session, this._pinned.id, this._pinned.exact, this._index.trail(this._pinned.id)) })
      }
    }
    this._renderOverlay()
    this._scheduleState()
  }

  // reveal: выбор со страницы — панель получает списки по цепочке, чтобы раскрыть дерево до компонента.
  private _pin(target: Target, reveal: boolean): void {
    const session = this._session!
    const header = session.getNodeHeader(target.id)
    const trail = this._index.trail(target.id)
    this._pinned = { ...target, revision: header?.revision ?? 0, updatedAt: header?.updatedAt ?? 0 }
    const runtimeId = this._index.runtimeOf(target.id)
    if (reveal && runtimeId) {
      const titles = createTitleResolver()
      this._callbacks.components(this._index.list(runtimeId, null, titles))
      for (const parentId of trail.slice(1, -1)) {
        this._callbacks.components(this._index.list(runtimeId, parentId, titles))
      }
    }
    this._callbacks.selection({ node: projectDetails(session, target.id, target.exact, trail) })
  }

  // Элемент под курсором приводится к экземпляру компонента, которому он принадлежит.
  private _locate(path: readonly EventTarget[]): Target | null {
    const session = this._session
    if (!session) {
      return null
    }
    let first = true
    for (const target of path) {
      if (!(target instanceof Element)) {
        continue
      }
      const id = target.getAttribute(LOCATOR_ATTRIBUTE)
      // Locator другой session (например, явной session Configurator) пропускается.
      if (id && this._index.has(id)) {
        const component = this._index.nearestComponent(id)
        return component ? { id: component, exact: first } : null
      }
      first = false
    }
    return null
  }

  private _renderOverlay(): void {
    const overlay = this._overlay
    const session = this._session
    if (!overlay || !session) {
      return
    }
    const target = this._picking && this._hover
      ? { ...this._hover, mode: 'hover' as const }
      : this._highlight
        ? { id: this._highlight, exact: true, mode: 'hover' as const }
        : this._pinned ? { ...this._pinned, mode: 'pinned' as const } : null
    const rect = target ? this._componentRect(target.id) : null
    if (!target || !rect) {
      overlay.hide()
      return
    }
    const summary = projectSummary(session, target.id, target.exact)
    overlay.show(rect, summary ? summary.componentTitle ?? summary.component : target.id, target.mode, target.exact)
  }

  // Область компонента — объединение его элементов первого уровня.
  private _componentRect(id: string): { left: number, top: number, width: number, height: number, bottom: number } | null {
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (const elementId of this._index.firstElements(id)) {
      const rect = findElement(elementId)?.getBoundingClientRect()
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        continue
      }
      left = Math.min(left, rect.left)
      top = Math.min(top, rect.top)
      right = Math.max(right, rect.right)
      bottom = Math.max(bottom, rect.bottom)
    }
    return Number.isFinite(left) ? { left, top, width: right - left, height: bottom - top, bottom } : null
  }

  private _scheduleState(): void {
    if (!this._stateTimer) {
      this._stateTimer = setTimeout(() => {
        this._stateTimer = null
        this._emitState()
      }, STATE_INTERVAL_MS)
    }
  }

  private _emitState(): void {
    this._callbacks.state({
      active: this._session !== null,
      picking: this._picking,
      projection: this._projection,
      nodes: this._session?.size ?? 0,
      registrations: this._registrations,
      registrationMs: Math.round(this._registrationMs * 100) / 100,
      ...(this._hint ? { hint: this._hint } : {}),
    })
  }

  // Sink обновляет индекс компонентов и измеряет стоимость регистрации в session.
  private _createSink(session: SFCRenderInspectionSession): SFCRenderInspectionSessionLike {
    return {
      registerNode: (input) => {
        const started = performance.now()
        try {
          const id = session.registerNode(input)
          this._index.register(id, input)
          return id
        }
        finally {
          this._registrations += 1
          this._registrationMs += performance.now() - started
        }
      },
      unregisterNode: (id) => {
        session.unregisterNode(id)
        this._index.unregister(id)
      },
      getNode: id => session.getNode(id),
      getTree: runtimeId => session.getTree(runtimeId),
      subscribe: listener => session.subscribe(listener),
      clearRuntime: (runtimeId) => {
        session.clearRuntime(runtimeId)
        this._index.clearRuntime(runtimeId)
      },
      clear: () => {
        session.clear()
        this._index.clear()
      },
    }
  }
}

function readAttachment(): SFCRenderInspectionAttachment | null {
  if (Endge.state !== 'ready') {
    return null
  }
  return (Endge.runtime as { renderInspection?: SFCRenderInspectionAttachment }).renderInspection ?? null
}

function findElement(id: string): Element | null {
  return document.querySelector(`[${LOCATOR_ATTRIBUTE}="${CSS.escape(id)}"]`)
}

function swallowEvent(event: Event): void {
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
}

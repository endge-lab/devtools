import type { SFCRenderInspectionNodeInput } from '@endge/core'
import type { ComponentItem, ComponentList, InstanceKind } from '../protocol/protocol'
import type { TitleResolver } from './entity-names'

const MAX_ITEMS = 500
// Поиск вложенных компонентов ограничен: большая таблица не должна блокировать кадр.
const MAX_SCAN = 20_000
const MAX_KEY = 80
const MAX_PREVIEW = 60
const SEPARATOR = '|'

interface CellMeta {
  rowId: string
  rowIndex: number
  columnKey: string
  columnTitle: string
  columnIndex: number
}

interface Entry {
  id: string
  parentId: string | null
  runtimeId: string
  kind: string
  tag: string
  nodeId: string
  scope: string
  identity: string
  iterationKey: string | null
  // Узел шаблона без DOM (определение колонки таблицы).
  definition: boolean
  // Ячейка, которую зарегистрировал renderer таблицы (`@endge/ui-vue`).
  cell: CellMeta | null
  // Короткое значение для подписи: значение ячейки или выражения.
  preview: string | null
  // Ссылки на данные без копирования: строки таблицы и входные props компонента.
  rows: readonly unknown[] | null
  rowKey: string
  componentProps: Record<string, unknown> | null
  // Литеральные key/title определения колонки.
  columnKey: string | null
  columnTitle: string | null
  // Исходные значения узла (session в ленивом режиме хранит их же): панель раскрывает их на любой глубине.
  input: SFCRenderInspectionNodeInput
}

export type LocatedRow
  = | { kind: 'row', id: string, rendered: boolean }
    | { kind: 'none' }

// Строки и ячейки таблицы вычисляются: строки — по данным таблицы, ячейки — по колонкам.
type Synthetic
  = | { type: 'row', tableId: string, row: string }
    | { type: 'cell', tableId: string, row: string, column: string }

interface ColumnModel {
  key: string
  title: string
  // Шаблон ячейки: определение Cell или Column, если оно зарегистрировано.
  templateId: string | null
}

interface RowModel {
  key: string
  index: number
  data: unknown
}

interface RenderedCell {
  // Ячейка, зарегистрированная renderer (`@endge/ui-vue`), или null для чужого renderer.
  cellId: string | null
  // Корневые узлы содержимого ячейки, если renderer регистрирует их прямо под таблицей.
  contentIds: string[]
}

interface TableModel {
  columns: ColumnModel[]
  rows: RowModel[]
  rowsByKey: Map<string, RowModel>
  // short(row) → short(column) → отрисованная ячейка.
  rendered: Map<string, Map<string, RenderedCell>>
}

export interface SyntheticDescription {
  type: 'row' | 'cell'
  tableId: string
  title: string
  row: RowModel | null
  column: ColumnModel | null
  value: unknown
}

export interface ListContext {
  titles: TitleResolver
}

/**
 * Лёгкий индекс смонтированных узлов SFC-сессии: только связи, идентичность и короткие подписи,
 * без проекции значений. Заполняется тем же sink, что и session, поэтому повторяет её жизненный цикл.
 *
 * Дерево панели показывает компоненты и таблицы. Строки таблицы берутся из её данных (`rows`,
 * `row-key`), колонки — из определений `Column`; отрисованное содержимое привязывается к строке
 * и колонке по метаданным ячейки или по scope рендера (`…/row:<key>/column:<key>`), поэтому
 * работает и с табличным renderer приложения.
 */
export class ComponentIndex {
  private readonly _entries = new Map<string, Entry>()
  private readonly _children = new Map<string, Set<string>>()
  private readonly _roots = new Map<string, Set<string>>()
  // Модели таблиц строятся лениво и сбрасываются при изменении их узлов.
  private readonly _tables = new Map<string, TableModel>()

  public register(id: string, input: SFCRenderInspectionNodeInput): void {
    const previous = this._entries.get(id)
    const entry = createEntry(id, input)
    this._entries.set(id, entry)
    this._invalidate(entry)
    // Повторная регистрация того же узла не меняет порядок среди соседей.
    if (previous && previous.parentId === entry.parentId && previous.runtimeId === entry.runtimeId) {
      return
    }
    if (previous) {
      this._unlink(previous)
    }
    this._link(entry)
  }

  public unregister(id: string): void {
    const pending = [id]
    while (pending.length) {
      const current = pending.pop()!
      const entry = this._entries.get(current)
      pending.push(...(this._children.get(current) ?? []))
      this._children.delete(current)
      this._tables.delete(current)
      if (entry) {
        this._invalidate(entry)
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
    this._tables.clear()
  }

  /**
   * Узел существует: строка — пока она есть в данных таблицы, ячейка — пока есть строка и колонка.
   */
  public has(id: string): boolean {
    if (this._entries.has(id)) {
      return true
    }
    return this.describeSynthetic(id) !== null
  }

  /**
   * Тип узла в дереве панели или `null`, если узел в дереве не показывается.
   */
  public classify(id: string): InstanceKind | null {
    const synthetic = parseSynthetic(id)
    if (synthetic) {
      return this.has(id) ? synthetic.type : null
    }
    const entry = this._entries.get(id)
    if (!entry || entry.kind === 'text') {
      return null
    }
    if (entry.kind === 'component') {
      return 'component'
    }
    if (entry.cell) {
      return 'cell'
    }
    if (isTable(entry)) {
      return 'table'
    }
    // Содержимое ячейки или шаблона: ближайшая граница — ячейка, определение колонки
    // или сама таблица (renderer приложения кладёт содержимое ячеек прямо под неё).
    let child = entry
    let current = entry.parentId ? this._entries.get(entry.parentId) : undefined
    while (current) {
      if (current.cell || isColumnDefinition(current) || (isTable(current) && !child.definition)) {
        return entry.kind === 'expression' ? 'value' : 'element'
      }
      if (current.kind === 'component' || isTable(current)) {
        return null
      }
      child = current
      current = current.parentId ? this._entries.get(current.parentId) : undefined
    }
    return null
  }

  /**
   * Ближайший показываемый в дереве узел, которому принадлежит узел страницы.
   */
  public nearestListed(id: string): string | null {
    let current = this._entries.get(id)
    while (current) {
      if (this.classify(current.id)) {
        return current.id
      }
      current = current.parentId ? this._entries.get(current.parentId) : undefined
    }
    return null
  }

  /**
   * Показываемые узлы от корня runtime до узла включительно; перед содержимым таблицы
   * вставляются её строка и ячейка.
   */
  public trail(id: string): string[] {
    const synthetic = parseSynthetic(id)
    const trail: string[] = []
    if (synthetic) {
      trail.push(id)
      if (synthetic.type === 'cell') {
        trail.unshift(syntheticId({ type: 'row', tableId: synthetic.tableId, row: synthetic.row }))
      }
    }
    let current = this._entries.get(synthetic ? synthetic.tableId : id)
    while (current) {
      if (this.classify(current.id)) {
        trail.unshift(current.id)
      }
      const place = this._placeInTable(current)
      if (place) {
        if (!place.cellId) {
          trail.unshift(syntheticId({ type: 'cell', tableId: place.tableId, row: place.row, column: place.column }))
        }
        trail.unshift(syntheticId({ type: 'row', tableId: place.tableId, row: place.row }))
      }
      current = current.parentId ? this._entries.get(current.parentId) : undefined
    }
    return trail
  }

  /**
   * Исходные значения зарегистрированного узла без проекции и обрезки.
   */
  public rawInput(id: string): SFCRenderInspectionNodeInput | null {
    return this._entries.get(id)?.input ?? null
  }

  public runtimeOf(id: string): string | null {
    return this._entries.get(parseSynthetic(id)?.tableId ?? id)?.runtimeId ?? null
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
   * Дочерние узлы дерева панели: компоненты и таблицы; у таблицы — строки из данных,
   * у строки — ячейки по колонкам, у ячейки — отрисованное содержимое или шаблон колонки.
   */
  public list(runtimeId: string, parentId: string | null, context: ListContext): ComponentList {
    const rootId = this.rootComponent(runtimeId)
    const base = { runtimeId, parentId, rootId }
    const synthetic = parentId ? parseSynthetic(parentId) : null
    if (synthetic) {
      const table = this._entries.get(synthetic.tableId)
      const model = table ? this._model(table) : null
      if (!table || !model) {
        return { ...base, items: [], omitted: 0 }
      }
      return synthetic.type === 'row'
        ? { ...base, ...this._limit(this._rowChildren(table, model, synthetic.row), context) }
        : { ...base, ...this._limit(this._cellChildren(model, synthetic.row, synthetic.column), context) }
    }
    const parent = parentId ? this._entries.get(parentId) : null
    if (parent && isTable(parent)) {
      const model = this._model(parent)
      const refs = model.rows.map(row => this._rowRef(parent, model, row))
      const rendered = refs.filter(ref => ref.type === 'row' && ref.rendered).length
      const note = model.rows.length > 0
        ? `Строк в данных: ${model.rows.length}, на странице отрисовано: ${rendered}. Подсветка и содержимое ячеек — только у отрисованных.`
        : undefined
      return { ...base, ...this._limit(refs, context), ...(note ? { note } : {}) }
    }
    if (parent && (parent.cell || this.classify(parent.id) === 'element' || this.classify(parent.id) === 'value')) {
      return { ...base, ...this._limit(this._contentChildren(parent.id), context) }
    }
    const start = parentId ?? rootId
    const found = start
      ? this._boundaries(start)
      : [...(this._roots.get(runtimeId) ?? [])].flatMap(id => this._entries.get(id)?.kind === 'component' ? [id] : this._boundaries(id))
    return { ...base, ...this._limit(found.map(id => ({ type: 'entry' as const, id })), context) }
  }

  /**
   * DOM-узлы, объединение которых подсвечивается для узла дерева.
   */
  public rectIds(id: string, limit = 200): string[] {
    const synthetic = parseSynthetic(id)
    if (synthetic) {
      const table = this._entries.get(synthetic.tableId)
      const row = table ? this._model(table).rendered.get(synthetic.row) : undefined
      if (!row) {
        return []
      }
      const cells = synthetic.type === 'row' ? [...row.values()] : [row.get(synthetic.column)].filter(cell => cell !== undefined)
      return cells
        .flatMap(cell => cell.cellId ? [cell.cellId] : cell.contentIds.flatMap(contentId => this.rectIds(contentId, limit)))
        .slice(0, limit)
    }
    const entry = this._entries.get(id)
    if (!entry || entry.definition) {
      return []
    }
    if (entry.kind === 'text' || entry.kind === 'expression') {
      return entry.parentId ? this.rectIds(entry.parentId, limit) : []
    }
    return entry.kind === 'component' ? this._firstElements(id, limit) : [id]
  }

  /**
   * Строка или ячейка таблицы: данные строки, колонка и значение для панели деталей.
   */
  public describeSynthetic(id: string): SyntheticDescription | null {
    const synthetic = parseSynthetic(id)
    const table = synthetic ? this._entries.get(synthetic.tableId) : undefined
    if (!synthetic || !table || !isTable(table)) {
      return null
    }
    const model = this._model(table)
    const row = model.rowsByKey.get(synthetic.row) ?? null
    if (!row && !model.rendered.has(synthetic.row)) {
      return null
    }
    if (synthetic.type === 'row') {
      return { type: 'row', tableId: table.id, title: rowTitle(row), row, column: null, value: row?.data }
    }
    const column = model.columns.find(item => shortKey(item.key) === synthetic.column) ?? null
    if (!column) {
      return null
    }
    const value = row && isObject(row.data) ? readPath(row.data, column.key) : undefined
    return { type: 'cell', tableId: table.id, title: column.title, row, column, value }
  }

  /**
   * Строка таблицы для значения из входных props компонента (путь внутри props).
   * Значение сопоставляется по ссылке, затем по ключу строки; путь внутрь строки
   * (`rows/3/weekdays`) поднимается до самой строки.
   */
  public locateRow(componentId: string, path: readonly string[]): LocatedRow {
    const component = this._entries.get(componentId)
    if (!component?.componentProps) {
      return { kind: 'none' }
    }
    const tables = this._boundaries(componentId).map(id => this._entries.get(id)).filter((entry): entry is Entry => Boolean(entry?.rows))
    const values: unknown[] = []
    let current: unknown = component.componentProps
    for (const key of path) {
      current = isObject(current) ? (current as Record<string, unknown>)[key] : undefined
      values.push(current)
    }
    for (let depth = values.length - 1; depth >= 0; depth -= 1) {
      const value = values[depth]
      if (!isObject(value) || Array.isArray(value)) {
        continue
      }
      for (const table of tables) {
        const key = matchRowKey(table, value)
        if (key === null) {
          continue
        }
        const row = shortKey(key)
        return {
          kind: 'row',
          id: syntheticId({ type: 'row', tableId: table.id, row }),
          rendered: this._model(table).rendered.has(row),
        }
      }
    }
    return { kind: 'none' }
  }

  // Ячейки строки по колонкам: зарегистрированная ячейка renderer или вычисленная.
  private _rowChildren(table: Entry, model: TableModel, row: string): ListedRef[] {
    const rendered = model.rendered.get(row)
    const data = model.rowsByKey.get(row)?.data
    return model.columns.map((column) => {
      const cell = rendered?.get(shortKey(column.key))
      if (cell?.cellId) {
        return { type: 'entry', id: cell.cellId }
      }
      return {
        type: 'cell',
        id: syntheticId({ type: 'cell', tableId: table.id, row, column: shortKey(column.key) }),
        column,
        value: isObject(data) ? readPath(data, column.key) : undefined,
        hasChildren: Boolean(cell?.contentIds.length) || Boolean(column.templateId && this._contentChildren(column.templateId).length),
      }
    })
  }

  // Отрисованное содержимое ячейки, а без отрисовки — шаблон колонки.
  private _cellChildren(model: TableModel, row: string, column: string): ListedRef[] {
    const cell = model.rendered.get(row)?.get(column)
    if (cell?.cellId) {
      return this._contentChildren(cell.cellId)
    }
    if (cell?.contentIds.length) {
      return cell.contentIds.filter(id => this._entries.get(id)?.kind !== 'text').map(id => ({ type: 'entry', id }))
    }
    const template = model.columns.find(item => shortKey(item.key) === column)?.templateId
    return template ? this._contentChildren(template) : []
  }

  private _rowRef(table: Entry, model: TableModel, row: RowModel): ListedRef {
    const key = shortKey(row.key)
    return { type: 'row', id: syntheticId({ type: 'row', tableId: table.id, row: key }), row, rendered: model.rendered.has(key) }
  }

  // Модель таблицы: колонки из определений и ячеек, строки из данных, отрисованные ячейки.
  // Ключ колонки в определении — директива `key`, которой нет в props определения, поэтому
  // определение сопоставляется с отрисованными ячейками по nodeId шаблона.
  private _model(table: Entry): TableModel {
    const cached = this._tables.get(table.id)
    if (cached) {
      return cached
    }
    interface Draft { key: string | null, title: string | null, templateId: string | null }
    const drafts: Draft[] = []
    const definitionByNode = new Map<string, Draft>()
    const byKey = new Map<string, Draft>()
    const rendered = new Map<string, Map<string, RenderedCell>>()
    const renderedOrder: Array<{ key: string, index: number }> = []
    const place = (row: string, column: string): RenderedCell => {
      let cells = rendered.get(shortKey(row))
      if (!cells) {
        cells = new Map()
        rendered.set(shortKey(row), cells)
      }
      let cell = cells.get(shortKey(column))
      if (!cell) {
        cell = { cellId: null, contentIds: [] }
        cells.set(shortKey(column), cell)
      }
      return cell
    }
    const column = (key: string, nodeId: string, title: string | null): void => {
      const draft = byKey.get(key) ?? definitionByNode.get(nodeId)
      if (draft) {
        draft.key ??= key
        draft.title ??= title
        byKey.set(key, draft)
        return
      }
      const created = { key, title, templateId: null }
      drafts.push(created)
      byKey.set(key, created)
    }
    const children = [...(this._children.get(table.id) ?? [])].map(id => this._entries.get(id)).filter((entry): entry is Entry => Boolean(entry))
    for (const entry of children) {
      if (!isColumnDefinition(entry)) {
        continue
      }
      const cellTemplate = [...(this._children.get(entry.id) ?? [])].find(id => this._entries.get(id)?.tag === 'Cell')
      const draft: Draft = { key: entry.columnKey, title: entry.columnTitle, templateId: cellTemplate ?? entry.id }
      drafts.push(draft)
      if (draft.key) {
        byKey.set(draft.key, draft)
      }
      const pending = [entry.id]
      while (pending.length) {
        const current = this._entries.get(pending.pop()!)
        if (current) {
          definitionByNode.set(current.nodeId, draft)
          pending.push(...(this._children.get(current.id) ?? []))
        }
      }
    }
    for (const entry of children) {
      if (entry.definition) {
        continue
      }
      if (entry.cell) {
        place(entry.cell.rowId, entry.cell.columnKey).cellId = entry.id
        renderedOrder.push({ key: entry.cell.rowId, index: entry.cell.rowIndex })
        column(entry.cell.columnKey, entry.nodeId, entry.cell.columnTitle)
        continue
      }
      const scoped = readCellScope(table, entry)
      if (scoped) {
        place(scoped.row, scoped.column).contentIds.push(entry.id)
        renderedOrder.push({ key: scoped.row, index: Number.MAX_SAFE_INTEGER })
        column(scoped.column, entry.nodeId, null)
      }
    }
    const columns = drafts.map((draft, index): ColumnModel => {
      const key = draft.key ?? `column_${index}`
      return { key, title: draft.title ?? key, templateId: draft.templateId }
    })
    const rows: RowModel[] = (table.rows ?? []).map((data, index) => ({
      key: rowId(isObject(data) ? readPath(data, table.rowKey) : undefined, index),
      index,
      data,
    }))
    const rowsByKey = new Map(rows.map(row => [shortKey(row.key), row]))
    // Отрисованные строки, которых нет в данных (данные таблицы недоступны), тоже показываются.
    for (const { key, index } of renderedOrder) {
      if (!rowsByKey.has(shortKey(key))) {
        const row = { key, index: index === Number.MAX_SAFE_INTEGER ? rows.length : index, data: undefined }
        rows.push(row)
        rowsByKey.set(shortKey(key), row)
      }
    }
    const model = { columns, rows, rowsByKey, rendered }
    this._tables.set(table.id, model)
    return model
  }

  // Строка и колонка узла, который лежит прямо под таблицей (ячейка или содержимое ячейки).
  private _placeInTable(entry: Entry): { tableId: string, row: string, column: string, cellId: string | null } | null {
    const table = entry.parentId ? this._entries.get(entry.parentId) : undefined
    if (!table || !isTable(table) || entry.definition) {
      return null
    }
    if (entry.cell) {
      return { tableId: table.id, row: shortKey(entry.cell.rowId), column: shortKey(entry.cell.columnKey), cellId: entry.id }
    }
    const scoped = readCellScope(table, entry)
    return scoped ? { tableId: table.id, row: shortKey(scoped.row), column: shortKey(scoped.column), cellId: null } : null
  }

  // Содержимое ячейки или шаблона: элементы, компоненты и выражения без текстовых узлов.
  private _contentChildren(parentId: string): ListedRef[] {
    const result: ListedRef[] = []
    for (const childId of this._children.get(parentId) ?? []) {
      const entry = this._entries.get(childId)
      if (entry && entry.kind !== 'text') {
        result.push({ type: 'entry', id: childId })
      }
    }
    return result
  }

  private _limit(refs: ListedRef[], context: ListContext): Pick<ComponentList, 'items' | 'omitted'> {
    const items: ComponentItem[] = []
    for (const ref of refs.slice(0, MAX_ITEMS)) {
      const item = this._item(ref, context)
      if (item) {
        items.push(item)
      }
    }
    return { items, omitted: Math.max(0, refs.length - MAX_ITEMS) }
  }

  private _item(ref: ListedRef, context: ListContext): ComponentItem | null {
    if (ref.type === 'row') {
      return {
        id: ref.id,
        kind: 'row',
        identity: 'row',
        title: rowTitle(ref.row),
        subtitle: ref.rendered ? null : 'не на экране',
        iterationKey: ref.row.key,
        hasChildren: true,
      }
    }
    if (ref.type === 'cell') {
      return { id: ref.id, kind: 'cell', identity: ref.column.key, title: ref.column.title, subtitle: preview(ref.value), iterationKey: null, hasChildren: ref.hasChildren }
    }
    const entry = this._entries.get(ref.id)
    const kind = entry ? this.classify(entry.id) : null
    if (!entry || !kind) {
      return null
    }
    switch (kind) {
      case 'component':
        return {
          id: entry.id,
          kind,
          identity: entry.identity,
          title: context.titles('component', entry.identity),
          subtitle: null,
          iterationKey: this._iterationKey(entry),
          hasChildren: this._boundaries(entry.id, 1, 2_000).length > 0,
        }
      case 'table':
        return {
          id: entry.id,
          kind,
          identity: entry.tag,
          title: 'Таблица',
          subtitle: entry.rows ? `${entry.rows.length} строк` : null,
          iterationKey: null,
          hasChildren: Boolean(entry.rows?.length) || (this._children.get(entry.id)?.size ?? 0) > 0,
        }
      case 'cell':
        return {
          id: entry.id,
          kind,
          identity: entry.cell!.columnKey,
          title: entry.cell!.columnTitle,
          subtitle: entry.preview,
          iterationKey: null,
          hasChildren: this._contentChildren(entry.id).length > 0,
        }
      default:
        return {
          id: entry.id,
          kind,
          identity: kind === 'value' ? '#expression' : entry.tag,
          title: kind === 'value' ? (entry.preview ?? '—') : entry.tag,
          subtitle: kind === 'value' ? null : entry.preview,
          iterationKey: null,
          hasChildren: this._contentChildren(entry.id).length > 0,
        }
    }
  }

  // Обход в порядке отрисовки до первого компонента или таблицы в каждой ветви.
  private _boundaries(startId: string, limit = Infinity, maxScan = MAX_SCAN): string[] {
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
      if (entry.kind === 'component' || isTable(entry)) {
        result.push(id)
        continue
      }
      stack.push(...[...(this._children.get(id) ?? [])].reverse())
    }
    return result
  }

  // Элементы DOM первого уровня внутри компонента: по ним строится подсветка.
  private _firstElements(componentId: string, limit: number): string[] {
    const result: string[] = []
    const stack = [...(this._children.get(componentId) ?? [])].reverse()
    while (stack.length && result.length < limit) {
      const id = stack.pop()!
      const entry = this._entries.get(id)
      if (!entry || entry.definition) {
        continue
      }
      if (entry.kind === 'element') {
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

  // Модель таблицы устаревает при изменении самой таблицы или её прямых потомков.
  private _invalidate(entry: Entry): void {
    this._tables.delete(entry.id)
    if (entry.parentId) {
      this._tables.delete(entry.parentId)
      // Определения Cell лежат под Column: шаблон колонки тоже часть модели.
      const parent = this._entries.get(entry.parentId)
      if (parent?.parentId && isColumnDefinition(parent)) {
        this._tables.delete(parent.parentId)
      }
    }
  }

  private _link(entry: Entry): void {
    const map = entry.parentId ? this._children : this._roots
    const key = entry.parentId ?? entry.runtimeId
    let set = map.get(key)
    if (!set) {
      set = new Set()
      map.set(key, set)
    }
    set.add(entry.id)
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

type ListedRef
  = | { type: 'entry', id: string }
    | { type: 'row', id: string, row: RowModel, rendered: boolean }
    | { type: 'cell', id: string, column: ColumnModel, value: unknown, hasChildren: boolean }

function createEntry(id: string, input: SFCRenderInspectionNodeInput): Entry {
  const meta = input.meta ?? {}
  const cell = readCell(meta.tableCell)
  const definition = meta.definition === true
  const table = input.tag === 'Table' && !definition
  return {
    id,
    parentId: input.parentId,
    runtimeId: input.runtimeId,
    kind: input.kind,
    tag: input.tag,
    nodeId: input.nodeId,
    scope: input.scope,
    identity: input.kind === 'component' ? input.componentIdentity : input.calledComponentIdentity ?? input.componentIdentity,
    iterationKey: readKey(meta.iterationKey),
    definition,
    cell,
    preview: cell ? preview(input.props.value) : input.kind === 'expression' ? preview(meta.value) : null,
    rows: table && Array.isArray(input.props.rows) ? input.props.rows : null,
    rowKey: readText(input.props['row-key'] ?? input.props.rowKey) ?? 'id',
    componentProps: input.kind === 'component' ? input.componentProps : null,
    columnKey: definition && input.tag === 'Column' ? readText(input.props.key) : null,
    columnTitle: definition && input.tag === 'Column' ? readText(input.props.title ?? input.props.name) : null,
    input,
  }
}

// Scope содержимого ячейки: `<scope таблицы>/table:<nodeId>/row:<key>/column:<key>`.
function readCellScope(table: Entry, entry: Entry): { row: string, column: string } | null {
  const marker = `/table:${table.nodeId}/row:`
  const start = entry.scope.lastIndexOf(marker)
  if (start < 0) {
    return null
  }
  const rest = entry.scope.slice(start + marker.length)
  const split = rest.lastIndexOf('/column:')
  if (split <= 0) {
    return null
  }
  return { row: rest.slice(0, split), column: rest.slice(split + '/column:'.length) }
}

function isTable(entry: Entry): boolean {
  return entry.kind === 'element' && entry.tag === 'Table' && !entry.definition
}

function isColumnDefinition(entry: Entry): boolean {
  return entry.definition && entry.tag === 'Column'
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object'
}

function rowTitle(row: RowModel | null): string {
  return row ? `Строка ${row.index + 1}` : 'Строка'
}

// Идентификатор строки так же, как у таблиц Endge и приложения: значение поля row-key или индекс.
function matchRowKey(table: Entry, value: object): string | null {
  const rows = table.rows ?? []
  const index = rows.indexOf(value)
  const own = readPath(value, table.rowKey)
  if (index >= 0) {
    return rowId(own, index)
  }
  if (own === undefined || own === null || own === '') {
    return null
  }
  const matched = rows.findIndex(row => isObject(row) && readPath(row, table.rowKey) === own)
  return matched >= 0 ? rowId(own, matched) : null
}

function rowId(value: unknown, index: number): string {
  const normalized = String(value ?? '').trim()
  return normalized || String(index)
}

function readPath(value: object, path: string): unknown {
  let current: unknown = value
  for (const key of path.split('.')) {
    current = isObject(current) ? (current as Record<string, unknown>)[key] : undefined
  }
  return current
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readCell(value: unknown): CellMeta | null {
  if (!isObject(value)) {
    return null
  }
  const cell = value as Record<string, unknown>
  if (typeof cell.rowId !== 'string' || typeof cell.columnKey !== 'string') {
    return null
  }
  return {
    rowId: cell.rowId,
    rowIndex: typeof cell.rowIndex === 'number' ? cell.rowIndex : 0,
    columnKey: cell.columnKey,
    columnTitle: typeof cell.columnTitle === 'string' && cell.columnTitle ? cell.columnTitle : cell.columnKey,
    columnIndex: typeof cell.columnIndex === 'number' ? cell.columnIndex : 0,
  }
}

function readKey(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).slice(0, 120)
  }
  return null
}

// Подпись значения без обхода больших структур.
function preview(value: unknown): string | null {
  if (value === null || value === undefined || value === '') {
    return null
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const text = String(value).replace(/\s+/g, ' ').trim()
    return text.length > MAX_PREVIEW ? `${text.slice(0, MAX_PREVIEW)}…` : text || null
  }
  return Array.isArray(value) ? `Array(${value.length})` : '{…}'
}

// Ключ строки или колонки в id: длинные значения и значения с разделителем — устойчивым хешем.
function shortKey(value: string): string {
  if (value.length <= MAX_KEY && !value.includes(SEPARATOR) && !value.startsWith('#')) {
    return value
  }
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0
  }
  return `#${(hash >>> 0).toString(36)}`
}

function syntheticId(synthetic: Synthetic): string {
  return synthetic.type === 'row'
    ? `${synthetic.tableId}${SEPARATOR}row${SEPARATOR}${synthetic.row}`
    : `${synthetic.tableId}${SEPARATOR}cell${SEPARATOR}${synthetic.row}${SEPARATOR}${synthetic.column}`
}

function parseSynthetic(id: string): Synthetic | null {
  const parts = id.split(SEPARATOR)
  if (parts.length === 3 && parts[1] === 'row') {
    return { type: 'row', tableId: parts[0]!, row: parts[2]! }
  }
  if (parts.length === 4 && parts[1] === 'cell') {
    return { type: 'cell', tableId: parts[0]!, row: parts[2]!, column: parts[3]! }
  }
  return null
}

// Переносимое представление значения props: отличает undefined, null и обрезку от обычных данных.
export type EncodedValue
  = | { t: 'undefined' }
    | { t: 'null' }
    | { t: 'boolean', v: boolean }
    | { t: 'number', v: number | 'NaN' | 'Infinity' | '-Infinity' }
    | { t: 'string', v: string, truncated?: true }
    | { t: 'array', items: EncodedValue[], omitted?: number, offset?: number }
    | { t: 'object', entries: Array<[string, EncodedValue]>, omitted?: number }
    | { t: 'truncated', reason: string }
    | { t: 'other', v: string }
    // Ветвь, которую панель догружает по пути при раскрытии.
    | { t: 'lazy', kind: 'object' | 'array', size: number }

const MAX_DEPTH = 8
const MAX_ITEMS = 50
const MAX_STRING = 2_000
const MAX_VALIDATE_NODES = 20_000
const STRING_TRUNCATION_SUFFIX = '…[truncated]'

/**
 * Кодирует уже ограниченную проекцию Core (`$truncated`-маркеры) в переносимое значение.
 * Дополнительные лимиты защищают канал, если проекция окажется больше ожидаемой.
 */
export function encodeValue(value: unknown, depth = 0, seen = new WeakSet<object>(), lazyAt = Infinity): EncodedValue {
  if (value === undefined) {
    return { t: 'undefined' }
  }
  if (value === null) {
    return { t: 'null' }
  }
  if (typeof value === 'boolean') {
    return { t: 'boolean', v: value }
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return { t: 'number', v: 'NaN' }
    }
    if (!Number.isFinite(value)) {
      return { t: 'number', v: value > 0 ? 'Infinity' : '-Infinity' }
    }
    return { t: 'number', v: value }
  }
  if (typeof value === 'string') {
    return encodeString(value)
  }
  if (typeof value !== 'object') {
    return { t: 'other', v: describePrimitive(value) }
  }
  if (seen.has(value)) {
    return { t: 'truncated', reason: 'circular' }
  }
  // Глубже первых уровней — ленивая заглушка: панель догрузит ветвь по пути, глубина не ограничена.
  if (depth >= lazyAt && !isTruncationMarker(value) && !(value instanceof Date)) {
    return stub(value)
  }
  if (depth >= MAX_DEPTH) {
    return { t: 'truncated', reason: 'depth' }
  }
  if (isTruncationMarker(value)) {
    return { t: 'truncated', reason: typeof value.reason === 'string' ? value.reason : 'limit' }
  }
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return encodeArray(value, depth, seen, lazyAt)
    }
    if (value instanceof Date) {
      return { t: 'other', v: Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString() }
    }
    return encodeObject(value as Record<string, unknown>, depth, seen, lazyAt)
  }
  catch {
    return { t: 'other', v: '[Unreadable]' }
  }
  finally {
    seen.delete(value)
  }
}

/**
 * Кодирует запись props; отсутствие ключа сохраняется отсутствием entry.
 */
export function encodeRecord(value: Record<string, unknown> | null | undefined): EncodedValue {
  if (!value) {
    return { t: 'object', entries: [] }
  }
  return encodeValue(value)
}

/**
 * Первые `levels` уровней значения целиком, глубже — ленивые заглушки (`t: 'lazy'`).
 * Для значений, которые пользователь раскрывает вручную на любой глубине.
 */
export function encodeLazy(value: unknown, levels: number): EncodedValue {
  return encodeValue(value, 0, new WeakSet<object>(), levels)
}

/**
 * Запись props с ленивыми ветвями глубже `levels`.
 */
export function encodeLazyRecord(value: Record<string, unknown> | null | undefined, levels: number): EncodedValue {
  return value ? encodeLazy(value, levels) : { t: 'object', entries: [] }
}

/**
 * Один уровень значения: примитивы целиком, вложенные объекты и массивы — ленивыми заглушками.
 * `offset` листает длинные массивы страницами по MAX_ITEMS.
 */
export function encodeShallow(value: unknown, offset = 0): EncodedValue {
  if (Array.isArray(value)) {
    const start = Math.min(Math.max(0, offset), value.length)
    const items = value.slice(start, start + MAX_ITEMS).map(stub)
    const rest = value.length - start - items.length
    return { t: 'array', items, ...(rest > 0 ? { omitted: rest } : {}), ...(start > 0 ? { offset: start } : {}) }
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const keys = Object.keys(value)
    const entries = keys.slice(0, MAX_ITEMS).map(key => [key, stub((value as Record<string, unknown>)[key])] as [string, EncodedValue])
    return { t: 'object', entries, ...(keys.length > MAX_ITEMS ? { omitted: keys.length - MAX_ITEMS } : {}) }
  }
  return encodeValue(value)
}

function stub(value: unknown): EncodedValue {
  if (Array.isArray(value)) {
    return { t: 'lazy', kind: 'array', size: value.length }
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return { t: 'lazy', kind: 'object', size: Object.keys(value).length }
  }
  return encodeValue(value)
}

/**
 * Проверяет входящее значение на стороне панели перед отображением.
 */
export function isEncodedValue(value: unknown): value is EncodedValue {
  let budget = MAX_VALIDATE_NODES
  function check(item: unknown, depth: number): boolean {
    if (--budget < 0 || depth > MAX_DEPTH + 2 || !item || typeof item !== 'object') {
      return false
    }
    const record = item as Record<string, unknown>
    switch (record.t) {
      case 'undefined':
      case 'null':
        return true
      case 'boolean':
        return typeof record.v === 'boolean'
      case 'number':
        return typeof record.v === 'number' || record.v === 'NaN' || record.v === 'Infinity' || record.v === '-Infinity'
      case 'string':
      case 'other':
        return typeof record.v === 'string' && record.v.length <= MAX_STRING + STRING_TRUNCATION_SUFFIX.length
      case 'truncated':
        return typeof record.reason === 'string'
      case 'lazy':
        return (record.kind === 'object' || record.kind === 'array') && isOptionalCount(record.size) && record.size !== undefined
      case 'array':
        return Array.isArray(record.items)
          && record.items.length <= MAX_ITEMS + 1
          && isOptionalCount(record.omitted)
          && isOptionalCount(record.offset)
          && record.items.every(child => check(child, depth + 1))
      case 'object':
        return Array.isArray(record.entries)
          && record.entries.length <= MAX_ITEMS + 1
          && isOptionalCount(record.omitted)
          && record.entries.every(entry => Array.isArray(entry)
            && entry.length === 2
            && typeof entry[0] === 'string'
            && check(entry[1], depth + 1))
      default:
        return false
    }
  }
  return check(value, 0)
}

function encodeString(value: string): EncodedValue {
  if (value.endsWith(STRING_TRUNCATION_SUFFIX)) {
    return { t: 'string', v: value.slice(0, -STRING_TRUNCATION_SUFFIX.length).slice(0, MAX_STRING), truncated: true }
  }
  return value.length > MAX_STRING
    ? { t: 'string', v: value.slice(0, MAX_STRING), truncated: true }
    : { t: 'string', v: value }
}

function encodeArray(value: unknown[], depth: number, seen: WeakSet<object>, lazyAt: number): EncodedValue {
  let omitted = 0
  let source = value
  const tail = value.at(-1)
  if (tail && typeof tail === 'object' && isTruncationMarker(tail) && typeof tail.omitted === 'number') {
    omitted = tail.omitted
    source = value.slice(0, -1)
  }
  if (source.length > MAX_ITEMS) {
    omitted += source.length - MAX_ITEMS
    source = source.slice(0, MAX_ITEMS)
  }
  const result: EncodedValue = { t: 'array', items: source.map(item => encodeValue(item, depth + 1, seen, lazyAt)) }
  if (omitted > 0) {
    result.omitted = omitted
  }
  return result
}

function encodeObject(value: Record<string, unknown>, depth: number, seen: WeakSet<object>, lazyAt: number): EncodedValue {
  let omitted = 0
  const entries: Array<[string, EncodedValue]> = []
  for (const [key, item] of Object.entries(value)) {
    if (key === '$truncated' && item && typeof item === 'object' && typeof (item as { omitted?: unknown }).omitted === 'number') {
      omitted += (item as { omitted: number }).omitted
      continue
    }
    if (entries.length >= MAX_ITEMS) {
      omitted += 1
      continue
    }
    entries.push([key, encodeValue(item, depth + 1, seen, lazyAt)])
  }
  const result: EncodedValue = { t: 'object', entries }
  if (omitted > 0) {
    result.omitted = omitted
  }
  return result
}

function isTruncationMarker(value: object): value is { $truncated: true, reason?: unknown, omitted?: unknown } {
  return (value as { $truncated?: unknown }).$truncated === true
}

function isOptionalCount(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 0)
}

function describePrimitive(value: unknown): string {
  if (typeof value === 'bigint') {
    return `${value}n`
  }
  if (typeof value === 'symbol') {
    return value.toString()
  }
  if (typeof value === 'function') {
    return '[Function]'
  }
  return String(value)
}

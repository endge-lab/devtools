import type { HostDetails, HostSection, HostValue } from '../protocol/protocol'
import { Endge } from '@endge/core'
import { encodeShallow } from '../protocol/value'

const REFRESH_MS = 2_000

export interface HostDetailsCallbacks {
  details: (details: HostDetails) => void
  value: (value: HostValue) => void
}

type SectionKey = HostSection['key']

/**
 * Данные выбранного runtime: только верхний уровень, вложенные ветви — по запросу панели.
 * Снимок берётся публичными методами host и обновляется, пока runtime выбран.
 */
export class HostDetailsWatcher {
  private _hostId: string | null = null
  private _timer: ReturnType<typeof setInterval> | null = null
  private _revision = 0
  private _roots = new Map<SectionKey, unknown>()

  public constructor(private readonly _callbacks: HostDetailsCallbacks) {}

  public select(hostId: string | null): void {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
    this._hostId = hostId
    this._roots.clear()
    if (hostId) {
      this._refresh()
      this._timer = setInterval(() => this._refresh(), REFRESH_MS)
    }
  }

  public stop(): void {
    this.select(null)
  }

  /**
   * Ветвь по пути из того же снимка, что и верхний уровень: значения согласованы между собой.
   */
  public value(request: { requestId: number, hostId: string, revision: number, path: string[], offset: number }): void {
    const reply = (value: HostValue['value'], error?: string): void => {
      this._callbacks.value({ requestId: request.requestId, hostId: request.hostId, revision: this._revision, path: request.path, value, ...(error ? { error } : {}) })
    }
    if (request.hostId !== this._hostId || !this._roots.has(request.path[0] as SectionKey)) {
      reply(null, 'Runtime больше не выбран')
      return
    }
    let current: unknown = this._roots.get(request.path[0] as SectionKey)
    for (const segment of request.path.slice(1)) {
      if (current === null || typeof current !== 'object') {
        reply(null, 'Путь больше не существует')
        return
      }
      current = (current as Record<string, unknown>)[segment]
    }
    reply(encodeShallow(current, request.offset))
  }

  private _refresh(): void {
    const hostId = this._hostId
    if (!hostId) {
      return
    }
    const sections: HostSection[] = []
    const roots = new Map<SectionKey, unknown>()
    let error: string | undefined
    try {
      const host = Endge.runtime.getRuntimeHosts().find(item => item.id === hostId) as unknown as Record<string, unknown> | undefined
      if (!host) {
        error = 'Runtime остановлен'
      }
      else {
        // Только публичные методы чтения: Store — данные, остальные — входы и выходы.
        const read = (key: SectionKey, method: string): void => {
          if (typeof host[method] !== 'function') {
            return
          }
          const value = (host[method] as () => unknown).call(host)
          if (key !== 'data' && value && typeof value === 'object' && Object.keys(value).length === 0) {
            return
          }
          roots.set(key, value)
          sections.push({ key, value: encodeShallow(value) })
        }
        read('data', 'getDataSnapshot')
        read('inputs', 'readInputs')
        read('outputs', 'getOutputs')
      }
    }
    catch (cause) {
      error = cause instanceof Error ? cause.message.slice(0, 500) : 'Не удалось прочитать данные runtime'
    }
    // Снимок обновляется всегда: вложенные ветви могли измениться при прежнем верхнем уровне.
    this._roots = roots
    this._revision += 1
    this._callbacks.details({ hostId, revision: this._revision, sections, ...(error ? { error } : {}) })
  }
}

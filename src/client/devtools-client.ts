import type { ClientMessages, ClientStatus, EditorMapping, EndgeLifecycleState, ExtensionEnvelope } from '../protocol/protocol'
import { Endge } from '@endge/core'
import { createEnvelope, DEVTOOLS_PROTOCOL, isRecord, readEnvelopeHeader, readExtensionCommand } from '../protocol/protocol'
import { captureDomain, captureEditorContext } from './domain-projection'
import { HostDetailsWatcher } from './host-details'
import { ElementInspector } from './inspector'

const STATE_POLL_MS = 500
const DOMAIN_THROTTLE_MS = 200
const DESTROYED_SNAPSHOTS = 20
const RUNTIME_EVENTS = ['runtime:host-status-changed', 'runtime:scopes-changed', 'runtime:registry-changed'] as const

export interface DevtoolsClientOptions {
  editors: EditorMapping[]
}

/**
 * Диагностический клиент одного документа. Общается только с content script своего окна
 * через `window.postMessage`; без подключённой панели не подписывается на Endge и не трогает DOM.
 */
export class DevtoolsClient {
  private readonly _sessionId = createSessionId()
  private readonly _inspector: ElementInspector
  private readonly _hostDetails: HostDetailsWatcher
  private _connected = false
  // Версия протокола исходящих сообщений: своя, пока расширение не подключилось на меньшей.
  private _protocol = DEVTOOLS_PROTOCOL
  private _statePoll: ReturnType<typeof setInterval> | null = null
  private _lastStatusKey = ''
  private _domainSubscribed = false
  private _domainOffs: VoidFunction[] = []
  private _domainTimer: ReturnType<typeof setTimeout> | null = null
  private _domainRevision = 0

  public constructor(private readonly _options: DevtoolsClientOptions) {
    this._inspector = new ElementInspector({
      state: state => this._post('inspector:state', state),
      hover: node => this._post('inspector:hover', { node }),
      selection: selection => this._post('inspector:selection', selection),
      components: list => this._post('components:list', list),
      notice: message => this._post('inspector:notice', { message }),
      nodeValue: value => this._post('node:value', value),
      componentsChanged: () => this._post('components:changed', {}),
    })
    this._hostDetails = new HostDetailsWatcher({
      details: details => this._post('host:details', details),
      value: value => this._post('host:value', value),
    })
  }

  public start(): void {
    window.addEventListener('message', this._onMessage)
    window.addEventListener('pagehide', this._onPageHide)
    // Content script уже ждёт: hello без подписки на Endge позволяет панели увидеть клиент.
    this._sendHello()
  }

  private readonly _onMessage = (event: MessageEvent): void => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return
    }
    const command = readExtensionCommand(event.data)
    if (command) {
      if (command.type === 'ext:connect') {
        this._protocol = command.protocol
      }
      this._handle(command)
      return
    }
    // Расширение новее или старше: представляемся своей версией — расширение перейдёт на неё,
    // если поддерживает, иначе покажет несовместимость, а не «нет клиента».
    if (readEnvelopeHeader(event.data, 'to-client').kind === 'incompatible' && isRecord(event.data) && event.data.type === 'ext:connect') {
      this._protocol = DEVTOOLS_PROTOCOL
      this._sendHello()
    }
  }

  private readonly _onPageHide = (): void => {
    this._disconnect()
    this._post('client:goodbye', {})
  }

  private _handle(command: ExtensionEnvelope): void {
    switch (command.type) {
      case 'ext:connect':
        this._connect(true)
        return
      case 'ext:disconnect':
        this._disconnect()
        return
      case 'domain:subscribe':
        this._connect()
        this._subscribeDomain()
        return
      case 'domain:unsubscribe':
        this._unsubscribeDomain()
        return
      case 'inspector:start':
        this._connect()
        if (this._readState() === 'ready') {
          this._inspector.start(command.payload.projection, command.payload.pick)
        }
        return
      case 'inspector:pin':
        if (this._readState() === 'ready') {
          this._inspector.pinId(command.payload.id)
        }
        return
      case 'inspector:highlight':
        this._inspector.highlight(command.payload.id, command.payload.hostIds ?? [])
        return
      case 'inspector:locate-value':
        if (this._readState() === 'ready') {
          this._inspector.locateValue(command.payload.componentId, command.payload.path, command.payload.mode)
        }
        return
      case 'inspector:mark':
        if (this._readState() === 'ready') {
          this._inspector.mark(command.payload.hostIds, command.payload.title)
        }
        return
      case 'components:list':
        this._connect()
        if (this._readState() === 'ready') {
          this._inspector.listComponents(command.payload.runtimeId, command.payload.parentId)
        }
        return
      case 'host:select':
        this._connect()
        this._hostDetails.select(this._readState() === 'ready' ? command.payload.hostId : null)
        return
      case 'node:value':
        this._inspector.nodeValue(command.payload)
        return
      case 'host:value':
        this._hostDetails.value(command.payload)
        return
      case 'inspector:stop':
        this._inspector.stop()
        return
      case 'inspector:pick':
        this._inspector.pick()
        return
      case 'inspector:cancel-pick':
        this._inspector.cancelPick()
        return
      case 'inspector:unpin':
        this._inspector.unpin()
    }
  }

  // Представление повторяется только на ext:connect или при первом подключении:
  // ответ hello на каждую команду панели легко превращается в цикл.
  private _connect(greet = false): void {
    if (!this._connected) {
      this._connected = true
      this._lastStatusKey = ''
      this._statePoll = setInterval(() => this._pollState(), STATE_POLL_MS)
      greet = true
    }
    if (greet) {
      this._sendHello()
    }
    this._pollState()
  }

  private _disconnect(): void {
    if (!this._connected) {
      return
    }
    this._connected = false
    if (this._statePoll) {
      clearInterval(this._statePoll)
      this._statePoll = null
    }
    this._unsubscribeDomain()
    this._inspector.stop(false)
    this._hostDetails.stop()
  }

  // Hello уходит до boot приложения: обращение к модулям Endge здесь сконфигурировало бы
  // federation раньше `Endge.use(...)` приложения. Поддержку инспекции клиент сообщает при старте инспектора.
  private _sendHello(): void {
    this._post('client:hello', {
      clientVersion: __ENDGE_DEVTOOLS_VERSION__,
      frame: { url: window.location.href, top: window.top === window, title: document.title },
      capabilities: { domain: true, inspector: true },
    })
  }

  // Lifecycle Endge, смена workspace/фасетов и повторный boot определяются по фактическому состоянию.
  private _pollState(): void {
    const state = this._readState()
    const status: ClientStatus = {
      state,
      ...(state === 'failed' ? { detail: describeError(readLastError()) } : {}),
      editor: state === 'ready' ? captureEditorContext(this._options.editors) : null,
    }
    const key = JSON.stringify(status)
    if (key === this._lastStatusKey) {
      return
    }
    const previousState = this._lastStatusKey ? (JSON.parse(this._lastStatusKey) as ClientStatus).state : null
    this._lastStatusKey = key
    if (previousState !== state) {
      this._onLifecycleChange(state)
    }
    this._post('client:status', status)
  }

  private _onLifecycleChange(state: EndgeLifecycleState | 'unavailable'): void {
    if (state === 'ready') {
      if (this._domainSubscribed) {
        this._attachDomainListeners()
        this._scheduleDomain()
      }
      return
    }
    // Новый boot: старые подписки и session принадлежат прежнему поколению runtime.
    this._detachDomainListeners()
    this._hostDetails.stop()
    if (this._inspector.active) {
      this._inspector.stop()
    }
  }

  private _subscribeDomain(): void {
    this._domainSubscribed = true
    if (this._readState() === 'ready') {
      this._attachDomainListeners()
      this._scheduleDomain(0)
    }
  }

  private _unsubscribeDomain(): void {
    this._domainSubscribed = false
    this._detachDomainListeners()
  }

  private _attachDomainListeners(): void {
    this._detachDomainListeners()
    const schedule = () => this._scheduleDomain()
    try {
      const lease = Endge.runtime.acquireDestroyedHostSnapshots(DESTROYED_SNAPSHOTS)
      this._domainOffs.push(
        () => lease.release(),
        Endge.runtime.subscribe(schedule),
        Endge.context.subscribe(schedule),
        Endge.workspace.subscribe(schedule),
      )
      Endge.events.on([...RUNTIME_EVENTS], schedule)
      this._domainOffs.push(() => Endge.events.off([...RUNTIME_EVENTS], schedule))
    }
    catch {
      this._detachDomainListeners()
    }
  }

  private _detachDomainListeners(): void {
    for (const off of this._domainOffs.splice(0)) {
      try {
        off()
      }
      catch {}
    }
    if (this._domainTimer) {
      clearTimeout(this._domainTimer)
      this._domainTimer = null
    }
  }

  private _scheduleDomain(delay = DOMAIN_THROTTLE_MS): void {
    if (this._domainTimer || !this._domainSubscribed) {
      return
    }
    this._domainTimer = setTimeout(() => {
      this._domainTimer = null
      if (!this._domainSubscribed || this._readState() !== 'ready') {
        return
      }
      try {
        this._post('domain:snapshot', { revision: ++this._domainRevision, domain: captureDomain() })
      }
      catch (error) {
        console.warn('[endge-devtools] domain snapshot failed', error)
        this._post('domain:error', { revision: ++this._domainRevision, message: describeError(error) })
      }
    }, delay)
  }

  private _readState(): EndgeLifecycleState | 'unavailable' {
    try {
      return Endge.state
    }
    catch {
      return 'unavailable'
    }
  }

  private _post<K extends keyof ClientMessages>(type: K, payload: ClientMessages[K]): void {
    window.postMessage(createEnvelope('to-extension', this._sessionId, type, payload, this._protocol), window.location.origin)
  }
}

function createSessionId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function readLastError(): unknown {
  try {
    return Endge.lastError
  }
  catch {
    return null
  }
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Endge boot failed'
  return message.slice(0, 500) || 'Endge boot failed'
}

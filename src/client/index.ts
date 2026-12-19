import type { EditorMapping } from '../protocol/protocol'
import { DevtoolsClient } from './devtools-client'

export interface EndgeDevtoolsClientOptions {
  editors?: EditorMapping[]
}

const CLIENT_KEY = Symbol.for('@endge/devtools/client')

/**
 * Запускает диагностический клиент в текущем документе один раз.
 * Вызывается модулем, который добавляет `@endge/devtools/vite` при разработке или сборке стенда.
 */
export function startEndgeDevtoolsClient(options: EndgeDevtoolsClientOptions = {}): void {
  if (typeof window === 'undefined') {
    return
  }
  const registry = window as unknown as Record<symbol, DevtoolsClient | undefined>
  if (registry[CLIENT_KEY]) {
    return
  }
  const client = new DevtoolsClient({ editors: options.editors ?? [] })
  registry[CLIENT_KEY] = client
  client.start()
}

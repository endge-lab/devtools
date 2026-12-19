import type { Plugin } from 'vite'
import process from 'node:process'
import { DEVTOOLS_BUILD_META } from '../protocol/page'

export interface EndgeDevtoolsEditorOption {
  // Адрес Configurator, который принимает переход к документу.
  url: string
  // Backend, которому соответствует этот Configurator; без значения — любой backend приложения.
  backendUrl?: string
}

export interface EndgeDevtoolsOptions {
  // Явное соответствие backend и Configurator; по умолчанию берётся из переменных окружения приложения.
  editors?: EndgeDevtoolsEditorOption | EndgeDevtoolsEditorOption[]
}

// Адрес Configurator в окружении приложения; backend — тот же, что у приложения.
export const CONFIGURATOR_URL_ENV = 'VITE_ENDGE_SERVICE_CONFIGURATOR_URL'
const BACKEND_URL_ENV = 'VITE_ENDGE_SERVICE_BACKEND_URL'

const CLIENT_ENTRY = '/@endge-devtools/client'
const RESOLVED_CLIENT_ENTRY = '\0endge-devtools-client'
const CLIENT_SPECIFIER = '@endge/devtools/client'

/**
 * Подключает диагностический клиент к `vite serve` и к явно разрешённой сборке.
 * Конфигурация Endge (backend, workspace, фасеты) читается клиентом из работающего приложения.
 */
export function endgeDevtools(options: EndgeDevtoolsOptions = {}): Plugin {
  let editors = normalizeEditors(options.editors)
  return {
    name: 'endge-devtools',
    apply: (_, { command }) => command === 'serve' || process.env.ENDGE_DEVTOOLS_BUILD === '1',
    config(_, { command }) {
      return {
        ...(command === 'serve' ? { optimizeDeps: { include: [CLIENT_SPECIFIER] } } : {}),
        resolve: { dedupe: ['@endge/core'] },
      }
    },
    configResolved(config) {
      if (editors.length > 0) {
        return
      }
      const configurator = config.env[CONFIGURATOR_URL_ENV]
      if (typeof configurator !== 'string' || !configurator.trim()) {
        return
      }
      // Ошибка в адресе не должна останавливать dev-сервер: панель объяснит, почему переход недоступен.
      try {
        const backend = config.env[BACKEND_URL_ENV]
        editors = normalizeEditors({
          url: configurator,
          ...(typeof backend === 'string' && backend.trim() ? { backendUrl: backend } : {}),
        })
      }
      catch (error) {
        config.logger.warn(`[endge-devtools] ${CONFIGURATOR_URL_ENV} пропущен: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    resolveId(id) {
      return id === CLIENT_ENTRY ? RESOLVED_CLIENT_ENTRY : null
    },
    load(id) {
      if (id !== RESOLVED_CLIENT_ENTRY) {
        return null
      }
      return [
        `import { startEndgeDevtoolsClient } from ${JSON.stringify(CLIENT_SPECIFIER)}`,
        `startEndgeDevtoolsClient(${JSON.stringify({ editors })})`,
      ].join('\n')
    },
    transformIndexHtml: {
      order: 'pre',
      handler(_, { server }) {
        return [{
          tag: 'meta',
          attrs: { name: DEVTOOLS_BUILD_META, content: server ? 'serve' : 'build' },
          injectTo: 'head',
        }, {
          tag: 'script',
          attrs: { type: 'module', src: CLIENT_ENTRY },
          injectTo: 'head',
        }]
      },
    },
  }
}

function normalizeEditors(value: EndgeDevtoolsOptions['editors']): EndgeDevtoolsEditorOption[] {
  const items = value === undefined ? [] : Array.isArray(value) ? value : [value]
  return items.map((item) => {
    const url = readHttpURL(item.url, 'editors[].url')
    const backendUrl = item.backendUrl === undefined ? undefined : readHttpURL(item.backendUrl, 'editors[].backendUrl')
    return backendUrl ? { url, backendUrl } : { url }
  })
}

function readHttpURL(value: unknown, field: string): string {
  const url = typeof value === 'string' ? URL.parse(value.trim()) : null
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new TypeError(`[endge-devtools] ${field} must be an http(s) URL`)
  }
  return url.href.replace(/\/+$/, '')
}

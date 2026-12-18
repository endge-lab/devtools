import type { CompiledDocumentDescriptor } from '@endge/core'
import { Endge } from '@endge/core'

interface Named {
  displayName?: string | null
  name?: string | null
}

type DomainReader = Record<string, ((identity: string) => Named | null | undefined) | undefined>

// Getter домена и типы каталога для каждого типа представления; совпадает с подписями Configurator.
const SOURCES: Record<string, { getters: string[], catalog: string[] }> = {
  'composition': { getters: ['getComposition'], catalog: ['composition'] },
  'component': { getters: ['getComponentSFC', 'getComponent'], catalog: ['component-sfc', 'component'] },
  'filter-view': { getters: ['getComponentSFC'], catalog: ['component-sfc'] },
  'store': { getters: ['getStore'], catalog: ['store'] },
  'vocab': { getters: ['getVocab'], catalog: ['vocabs', 'vocab'] },
  'query': { getters: ['getQuery'], catalog: ['query', 'query-rest', 'query-graphql', 'query-custom'] },
  'filter': { getters: ['getFilter'], catalog: ['filter', 'default-filter'] },
  'stream': { getters: ['getStream'], catalog: ['stream'] },
  'simulation': { getters: ['getSimulation'], catalog: ['simulation'] },
  'action': { getters: ['getAction'], catalog: ['action'] },
  'page': { getters: ['getPage'], catalog: ['page'] },
  'i18n': { getters: ['getI18nBundle'], catalog: ['i18n-bundles'] },
  'style': { getters: ['getStyle'], catalog: ['style'] },
}

export type TitleResolver = (type: string, identity: string) => string | null

/**
 * Разрешает отображаемое имя документа: сначала загруженный Domain, затем Program catalog.
 * Кэш живёт в пределах одного снимка.
 */
export function createTitleResolver(): TitleResolver {
  const cache = new Map<string, string | null>()
  let catalog: Map<string, string> | null = null
  const domain = safe(() => Endge.domain as unknown as DomainReader)

  const fromCatalog = (types: string[], identity: string): string | null => {
    catalog ??= indexCatalog()
    for (const type of types) {
      const name = catalog.get(`${type}\u0000${identity}`)
      if (name) {
        return name
      }
    }
    return null
  }

  return (type, identity) => {
    if (!identity) {
      return null
    }
    const key = `${type}\u0000${identity}`
    if (cache.has(key)) {
      return cache.get(key)!
    }
    const source = SOURCES[type]
    let title: string | null = null
    for (const getter of source?.getters ?? []) {
      const entity = safe(() => domain?.[getter]?.(identity))
      title = text(entity?.displayName) ?? text(entity?.name)
      if (title) {
        break
      }
    }
    title ??= source ? fromCatalog(source.catalog, identity) : null
    cache.set(key, title)
    return title
  }
}

function indexCatalog(): Map<string, string> {
  const index = new Map<string, string>()
  const documents = safe(() => Object.values(Endge.program.catalog.documents) as CompiledDocumentDescriptor[]) ?? []
  for (const document of documents) {
    const name = text(document.displayName)
    if (name && name !== document.identity) {
      index.set(`${document.entityType}\u0000${document.identity}`, name)
      index.set(`${document.documentType ?? ''}\u0000${document.identity}`, name)
    }
  }
  return index
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function safe<T>(read: () => T): T | null {
  try {
    return read() ?? null
  }
  catch {
    return null
  }
}

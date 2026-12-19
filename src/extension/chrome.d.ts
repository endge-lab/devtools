// Минимальные декларации используемых Chrome Extension API (MV3) без отдельной зависимости.
declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: { id?: number, windowId?: number, url?: string }
      frameId?: number
      documentId?: string
      url?: string
      origin?: string
    }
    interface Port {
      name: string
      sender?: MessageSender
      postMessage: (message: unknown) => void
      disconnect: () => void
      onMessage: { addListener: (callback: (message: unknown, port: Port) => void) => void }
      onDisconnect: { addListener: (callback: (port: Port) => void) => void }
    }
    function connect(info: { name: string }): Port
    function getManifest(): { version: string, version_name?: string }
    const onConnect: { addListener: (callback: (port: Port) => void) => void }
    const lastError: { message?: string } | undefined
  }
  namespace tabs {
    function update(tabId: number, properties: { active?: boolean }): Promise<unknown>
    function create(properties: { url: string, active?: boolean, openerTabId?: number }): Promise<unknown>
  }
  namespace windows {
    function update(windowId: number, properties: { focused?: boolean }): Promise<unknown>
  }
  namespace permissions {
    function request(permissions: { origins: string[] }): Promise<boolean>
  }
  namespace scripting {
    function getRegisteredContentScripts(filter: { ids: string[] }): Promise<{ id: string }[]>
    function registerContentScripts(scripts: {
      id: string
      matches: string[]
      js: string[]
      allFrames: boolean
      runAt: 'document_start'
    }[]): Promise<void>
  }
  namespace devtools {
    namespace panels {
      function create(title: string, iconPath: string, pagePath: string, callback?: (panel: unknown) => void): void
    }
    namespace inspectedWindow {
      const tabId: number
      function eval(expression: string, callback: (result: unknown, exception?: unknown) => void): void
    }
    namespace network {
      const onNavigated: {
        addListener: (callback: (url: string) => void) => void
        removeListener: (callback: (url: string) => void) => void
      }
    }
  }
}

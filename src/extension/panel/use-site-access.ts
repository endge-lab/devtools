import { onBeforeUnmount, onMounted, ref } from 'vue'
import { DEVTOOLS_BUILD_META } from '../../protocol/page'

export function useSiteAccess() {
  const hostname = ref<string | null>(null)
  const requesting = ref(false)
  const feedback = ref<string | null>(null)
  let navigation = 0

  function readSite(): void {
    const currentNavigation = ++navigation
    hostname.value = null
    feedback.value = null
    const marker = `meta[name="${DEVTOOLS_BUILD_META}"][content="build"]`
    chrome.devtools.inspectedWindow.eval(
      `document.querySelector(${JSON.stringify(marker)}) ? location.origin : null`,
      (result, exception) => {
        if (exception || currentNavigation !== navigation || typeof result !== 'string') {
          return
        }
        try {
          const url = new URL(result)
          if (url.protocol === 'https:' && url.hostname !== 'localhost' && !url.hostname.endsWith('.localhost') && url.hostname !== '127.0.0.1') {
            hostname.value = url.hostname
          }
        }
        catch {}
      },
    )
  }

  async function allowSite(): Promise<void> {
    const host = hostname.value
    if (!host || requesting.value) {
      return
    }
    const currentNavigation = navigation
    const origin = `https://${host}/*`
    const id = `endge-devtools-${host}`
    requesting.value = true
    feedback.value = null
    try {
      // Chrome требует вызвать запрос непосредственно из пользовательского действия.
      if (!await chrome.permissions.request({ origins: [origin] })) {
        return
      }
      if ((await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length === 0) {
        await chrome.scripting.registerContentScripts([{
          id,
          matches: [origin],
          js: ['content.js'],
          allFrames: true,
          runAt: 'document_start',
        }])
      }
      if (currentNavigation === navigation) {
        feedback.value = 'Доступ разрешён. Обновите страницу приложения.'
      }
    }
    catch {
      if (currentNavigation === navigation) {
        feedback.value = 'Chrome не смог подключить расширение к этому сайту. Проверьте доступ в настройках расширения.'
      }
    }
    finally {
      requesting.value = false
    }
  }

  onMounted(() => {
    readSite()
    chrome.devtools.network.onNavigated.addListener(readSite)
  })
  onBeforeUnmount(() => {
    navigation += 1
    chrome.devtools.network.onNavigated.removeListener(readSite)
  })

  return { hostname, requesting, feedback, allowSite }
}

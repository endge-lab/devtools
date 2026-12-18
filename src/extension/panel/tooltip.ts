import type { Directive } from 'vue'
import { reactive } from 'vue'

// Единственная подсказка панели: быстрее и заметнее нативного title и работает на disabled-кнопках.
export const tooltipState = reactive({
  text: '',
  visible: false,
  anchor: { left: 0, top: 0, right: 0, bottom: 0 },
})

const SHOW_DELAY_MS = 350

interface TipElement extends HTMLElement {
  __tip?: string | null
  __tipOff?: VoidFunction
}

let current: TipElement | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function hide(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  current = null
  tooltipState.visible = false
}

function show(element: TipElement): void {
  if (!element.__tip || !element.isConnected) {
    return
  }
  const rect = element.getBoundingClientRect()
  tooltipState.text = element.__tip
  tooltipState.anchor = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  tooltipState.visible = true
}

window.addEventListener('scroll', hide, { capture: true, passive: true })
window.addEventListener('blur', hide)

/**
 * `v-tip="'Текст'"`: краткая подсказка при наведении. Пустое значение — без подсказки.
 */
export const vTip: Directive<TipElement, string | null | undefined> = {
  mounted(element, binding) {
    element.__tip = binding.value || null
    const enter = (): void => {
      if (!element.__tip) {
        return
      }
      if (timer) {
        clearTimeout(timer)
      }
      current = element
      // Соседние элементы показывают подсказку сразу, если одна уже открыта.
      timer = setTimeout(() => current === element && show(element), tooltipState.visible ? 0 : SHOW_DELAY_MS)
    }
    const leave = (): void => {
      if (current === element) {
        hide()
      }
    }
    element.addEventListener('pointerenter', enter)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('pointerdown', leave)
    element.__tipOff = () => {
      element.removeEventListener('pointerenter', enter)
      element.removeEventListener('pointerleave', leave)
      element.removeEventListener('pointerdown', leave)
      leave()
    }
  },
  updated(element, binding) {
    element.__tip = binding.value || null
    if (current === element && tooltipState.visible) {
      if (element.__tip) {
        tooltipState.text = element.__tip
      }
      else {
        hide()
      }
    }
  },
  beforeUnmount(element) {
    element.__tipOff?.()
  },
}

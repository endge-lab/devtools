import { reactive } from 'vue'

// Состояние представления панели переживает новые снимки домена и перерисовки страницы.
export const uiState = reactive({
  // Runtime, по которому дерево сужено до цепочки; null — показано всё дерево.
  focusRuntime: null as string | null,
  // Явно раскрытые и свёрнутые строки дерева (поверх раскрытия по умолчанию).
  expanded: new Set<string>(),
  collapsed: new Set<string>(),
  // Выбранная строка дерева: детали показываются под деревом.
  selected: null as string | null,
  filter: '',
  // Незапущенные runtime скрыты по умолчанию: дерево показывает то, что сейчас работает.
  hideNotStarted: true,
  // Высота панели деталей в пикселях; null — по умолчанию.
  detailsHeight: null as number | null,
  // Открытые секции карточек (ключ секции -> открыта).
  sections: {} as Record<string, boolean>,
})

export function sectionOpen(key: string, fallback: boolean): boolean {
  return uiState.sections[key] ?? fallback
}

export function toggleSection(key: string, fallback: boolean): void {
  uiState.sections[key] = !sectionOpen(key, fallback)
}

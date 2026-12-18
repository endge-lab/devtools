import type { Component } from 'vue'
import {
  BookOpen,
  Braces,
  CircleAlert,
  Code,
  Columns2,
  Columns3,
  Cpu,
  Database,
  FileQuestion,
  Filter,
  FlaskConical,
  Folder,
  History,
  Languages,
  Layers3,
  LoaderCircle,
  Network,
  Palette,
  Pause,
  Play,
  Puzzle,
  RadioTower,
  Rows3,
  Send,
  SlidersHorizontal,
  Square,
  SquareDashed,
  Table2,
  Variable,
  Zap,
} from '@lucide/vue'

export interface TypePresentation {
  icon: Component
  color: string
  label: string
}

// Иконки и цвета совпадают с Runtime Widget Configurator (document-presentation).
const TYPES: Record<string, TypePresentation> = {
  'composition': { icon: Network, color: '#8b5cf6', label: 'Композиция' },
  'component': { icon: Puzzle, color: '#3b82f6', label: 'Компонент' },
  'filter-view': { icon: SlidersHorizontal, color: '#3b82f6', label: 'Представление фильтра' },
  'store': { icon: Database, color: '#10b981', label: 'Хранилище' },
  'vocab': { icon: BookOpen, color: '#14b8a6', label: 'Словарь' },
  'query': { icon: Send, color: '#f97316', label: 'Запрос' },
  'filter': { icon: Filter, color: '#f43f5e', label: 'Фильтр' },
  'stream': { icon: RadioTower, color: '#f97316', label: 'Поток' },
  'controller': { icon: Cpu, color: '#8b5cf6', label: 'Контроллер' },
  'action': { icon: Zap, color: '#f59e0b', label: 'Действие' },
  'simulation': { icon: FlaskConical, color: '#ec4899', label: 'Симуляция' },
  'page': { icon: Columns3, color: '#818cf8', label: 'Страница' },
  'scope': { icon: Layers3, color: '#64748b', label: 'Область' },
  'group': { icon: Folder, color: '#eab308', label: 'Данные и ресурсы' },
  'i18n': { icon: Languages, color: '#f59e0b', label: 'Переводы' },
  'style': { icon: Palette, color: '#d946ef', label: 'Стиль' },
  'history': { icon: History, color: '#64748b', label: 'История операций' },
  'data': { icon: Braces, color: '#64748b', label: 'Данные' },
  // Экземпляры внутри компонента: таблица, её колонки и строки, ячейка и содержимое.
  'table': { icon: Table2, color: '#0ea5e9', label: 'Таблица' },
  'columns': { icon: Columns3, color: '#0ea5e9', label: 'Колонки таблицы' },
  'column': { icon: Columns2, color: '#0ea5e9', label: 'Колонка' },
  'row': { icon: Rows3, color: '#0ea5e9', label: 'Строка таблицы' },
  'cell': { icon: SquareDashed, color: '#0ea5e9', label: 'Ячейка' },
  'element': { icon: Code, color: '#64748b', label: 'Элемент' },
  'value': { icon: Variable, color: '#64748b', label: 'Выражение' },
}

export function typePresentation(type: string): TypePresentation {
  return TYPES[type] ?? { icon: FileQuestion, color: '#ef4444', label: type }
}

export interface StatusPresentation {
  icon: Component
  color: string
  label: string
  spin: boolean
  running: boolean
}

// Состояния lifecycle как в RuntimeLifecycleStatusIcon Configurator.
export function statusPresentation(status: string | null): StatusPresentation | null {
  switch (status) {
    case null:
      return null
    case 'running':
    case 'active':
    case 'mounted':
      return { icon: Play, color: 'var(--ok)', label: 'Запущено', spin: false, running: true }
    case 'paused':
      return { icon: Pause, color: 'var(--warn)', label: 'На паузе', spin: false, running: false }
    case 'created':
    case 'activating':
    case 'resuming':
      return { icon: LoaderCircle, color: 'var(--info)', label: 'Запускается', spin: true, running: false }
    case 'pausing':
    case 'stopping':
      return { icon: LoaderCircle, color: 'var(--warn)', label: 'Останавливается', spin: true, running: false }
    case 'error':
    case 'failed':
      return { icon: CircleAlert, color: 'var(--err)', label: 'Ошибка', spin: false, running: false }
    case 'stopped':
    case 'unmounted':
    case 'destroyed':
    case 'inactive':
      return { icon: Square, color: 'var(--faint)', label: 'Остановлено', spin: false, running: false }
    case 'not-started':
      return { icon: Square, color: 'var(--faint)', label: 'Не запущено', spin: false, running: false }
    default:
      return { icon: Square, color: 'var(--faint)', label: status, spin: false, running: false }
  }
}

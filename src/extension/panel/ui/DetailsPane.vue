<script setup lang="ts">
import type { DomainNode } from '../../../protocol/protocol'
import type { EncodedValue } from '../../../protocol/value'
import type { FrameState } from '../connection'
import type { TreeNode } from '../tree-model'
import type { ValueLoader, ValueLocator } from './ValueTree.vue'
import { ArrowDownToLine, ArrowUpFromLine, ExternalLink, Info, MousePointerClick, Repeat } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { openEditor, panelState, requestHostValue, requestNodeValue, sendCommand } from '../connection'
import { editorLink } from '../editor-link'
import { vTip } from '../tooltip'
import { isComponentRuntime } from '../tree-model'
import EmptyState from './EmptyState.vue'
import IconButton from './IconButton.vue'
import { statusPresentation, typePresentation } from './presentation'
import Section from './Section.vue'
import ValueTree from './ValueTree.vue'

const props = defineProps<{
  node: TreeNode | null
  frame: FrameState
  // Корневой компонент выбранного runtime: его props — входные props runtime.
  rootId: string | null
}>()

const emit = defineEmits<{ select: [key: string] }>()

const domainNodes = computed(() => props.frame.domain?.nodes ?? [])
const byKey = computed(() => new Map(domainNodes.value.map(item => [item.key, item])))
const domain = computed<DomainNode | null>(() => props.node?.domain ?? null)
const type = computed(() => typePresentation(props.node?.type ?? 'data'))
const status = computed(() => statusPresentation(props.node?.status ?? null))

// Узел инспекции, чьи props показываем: выбранный компонент или корень runtime компонента.
const inspectedId = computed(() => props.node?.component?.item.id ?? props.rootId)
const inspected = computed(() => {
  const selection = panelState.selection
  return selection?.frameKey === props.frame.key && selection.node?.id === inspectedId.value ? selection.node : null
})

const host = computed(() => {
  const current = props.frame.host
  return current && current.hostId === domain.value?.hostId ? current : null
})

const SECTION_TITLES = { data: 'Данные', inputs: 'Входы', outputs: 'Выходы' } as const
const SECTION_HINTS = {
  data: 'Текущее состояние хранилища. Вложенные ветви загружаются при раскрытии.',
  inputs: 'Значения, привязанные к входам runtime',
  outputs: 'Последние результаты runtime',
} as const

const loader = computed<ValueLoader | null>(() => {
  const current = host.value
  if (!current) {
    return null
  }
  return async (path: string[], offset: number): Promise<EncodedValue | null> => {
    const reply = await requestHostValue(props.frame, current.hostId, current.revision, path, offset)
    return reply?.value ?? null
  }
})

// Строки во входных props компонента связаны со строками его таблиц: наведение подсвечивает
// строку на странице, кнопка выбирает её в дереве.
const locator = computed<ValueLocator | null>(() => {
  const componentId = inspected.value?.kind === 'component' ? inspected.value.id : null
  if (!componentId) {
    return null
  }
  // Путь в дереве значений начинается с секции `componentProps`.
  return (path, mode) => sendCommand(props.frame, 'inspector:locate-value', { componentId, path: path.slice(1), mode })
})

// Пояснение клиента показывается несколько секунд.
const now = ref(Date.now())
const noticeTimer = setInterval(() => {
  now.value = Date.now()
}, 1_000)
onBeforeUnmount(() => clearInterval(noticeTimer))
const notice = computed(() => panelState.notice && now.value - panelState.notice.at < 6_000 ? panelState.notice.message : null)
watch(() => panelState.notice, () => {
  now.value = Date.now()
})

const sources = computed(() => (domain.value?.dependsOn ?? []).map(key => byKey.value.get(key)).filter(item => item !== undefined))
const dependents = computed(() => domain.value ? domainNodes.value.filter(item => item.dependsOn.includes(domain.value!.key)) : [])

const facts = computed(() => {
  const node = domain.value
  if (!node) {
    return []
  }
  return [
    { label: 'Identity', value: node.identity || null, about: 'Identity документа в домене' },
    { label: 'Путь', value: node.path && node.path !== node.subtitle ? node.path : null, about: 'Полный путь внутри композиции' },
    { label: 'Активация', value: node.activation === 'manual' ? 'Вручную' : node.activation === 'startup' ? 'При запуске' : null, about: 'Когда runtime создаётся: при старте композиции или по событию' },
    { label: 'Запущен', value: node.createdAt ? new Date(node.createdAt).toLocaleTimeString() : null, about: 'Время создания runtime' },
  ].filter(item => item.value)
})

// Узел внутри компонента (таблица, строка, ячейка) открывает документ компонента-владельца.
const documentRef = computed(() => {
  if (domain.value) {
    return domain.value.document
  }
  const item = props.node?.component?.item
  if (!item) {
    return null
  }
  if (item.kind === 'component') {
    return { entityType: 'component-sfc', identity: item.identity }
  }
  return inspected.value ? { entityType: 'component-sfc', identity: inspected.value.componentIdentity } : null
})

const itemKind = computed(() => props.node?.component?.item.kind ?? null)
const isComponent = computed(() => itemKind.value === 'component' || Boolean(domain.value && isComponentRuntime(domain.value)))

// Разделы узла внутри компонента: что в нём и откуда значения.
const instanceSections = computed(() => {
  const node = inspected.value
  const kind = itemKind.value
  if (!node || !kind || kind === 'component') {
    return []
  }
  switch (kind) {
    case 'row':
      return [{ id: 'row', source: 'props', title: 'Данные строки', hint: 'Объект строки, переданный таблице', value: node.props, open: true }]
    case 'cell':
      return [
        { id: 'cell', source: 'props', title: 'Ячейка', hint: 'Колонка, заголовок и значение поля строки', value: node.props, open: true },
        { id: 'locals', source: 'locals', title: 'Контекст ячейки', hint: 'Строка и локальные значения шаблона ячейки', value: node.locals, open: false },
      ]
    case 'table':
      return [{ id: 'props', source: 'props', title: 'Свойства таблицы', hint: 'Вычисленные атрибуты Table', value: node.props, open: true }]
    default:
      return [
        { id: 'props', source: 'props', title: 'Свойства', hint: 'Вычисленные атрибуты элемента', value: node.props, open: true },
        { id: 'locals', source: 'locals', title: 'Локальные значения', hint: 'Переменные шаблона в точке отрисовки', value: node.locals, open: false },
      ]
  }
})

// Глубокие ветви значений узла догружаются по пути при раскрытии, на любой глубине.
const nodeLoader = computed<ValueLoader | null>(() => {
  const nodeId = inspected.value?.id
  if (!nodeId) {
    return null
  }
  return async (path: string[], offset: number): Promise<EncodedValue | null> => {
    const reply = await requestNodeValue(props.frame, nodeId, path, offset)
    return reply?.value ?? null
  }
})
const link = computed(() => editorLink(props.frame, documentRef.value))

const emptyReason = computed(() => {
  const selection = panelState.selection
  if (!props.node?.component || inspected.value) {
    return null
  }
  if (selection?.frameKey === props.frame.key && selection.reason === 'removed') {
    return itemKind.value === 'row' || itemKind.value === 'cell'
      ? 'Строка ушла с экрана (прокрутка или другая страница). Выберите её заново.'
      : 'Узел больше не отрисован. Выберите его заново в дереве.'
  }
  return 'Загрузка…'
})

function open(): void {
  if ('url' in link.value) {
    openEditor(link.value.url, link.value.request)
  }
}

function selectDomain(key: string): void {
  emit('select', `d:${key}`)
}
</script>

<template>
  <div class="details">
    <EmptyState v-if="!node" :icon="MousePointerClick" title="Выберите узел дерева или элемент на странице" detail="Здесь появятся входные props компонента или данные runtime." />

    <template v-else>
      <header class="head">
        <component :is="type.icon" :size="18" :stroke-width="1.8" :color="type.color" class="head-icon" />
        <div class="head-text">
          <div v-tip="node.tip ?? node.title" class="name">
            {{ node.component?.item.title ?? node.component?.item.identity ?? node.title }}
          </div>
          <div class="badges">
            <span v-tip="'Тип'" class="badge">{{ type.label }}</span>
            <span v-if="node.subtitle" v-tip="node.subtitleTip ?? ''" class="badge mono">{{ node.subtitle }}</span>
            <span v-if="inspected && itemKind && itemKind !== 'component'" v-tip="'Компонент, в котором отрисован узел'" class="badge">{{ inspected.componentTitle ?? inspected.component }}</span>
            <span v-if="node.component?.item.iterationKey" v-tip="'Ключ повтора (for, строка таблицы)'" class="badge mono"><Repeat :size="10" /> {{ node.component.item.iterationKey }}</span>
            <span v-if="status" v-tip="'Состояние lifecycle'" class="badge" :style="{ color: status.color }">
              <component :is="status.icon" :size="10" :stroke-width="2.5" :fill="status.running ? status.color : 'none'" />
              {{ status.label }}
            </span>
          </div>
        </div>
        <IconButton
          v-if="documentRef"
          :icon="ExternalLink"
          :label="'url' in link ? 'Открыть в Endge' : 'Открыть в Endge недоступно'"
          :hint="'url' in link ? 'Документ откроется в Configurator' : link.reason"
          :disabled="!('url' in link)"
          @click="open"
        />
      </header>

      <div v-if="notice" class="notice">
        <Info :size="13" /> {{ notice }}
      </div>
      <div class="sections">
        <Section v-if="isComponent" id="details:props" title="Входные props">
          <ValueTree v-if="inspected" :value="inspected.componentProps" root :path="['componentProps']" :loader="nodeLoader" :revision="inspected.updatedAt" :locator="locator" />
          <div v-else class="muted">
            {{ emptyReason ?? 'Раскройте компонент на странице, чтобы увидеть props.' }}
          </div>
        </Section>
        <template v-else-if="node.component">
          <div v-if="!inspected" class="muted pad">
            {{ emptyReason }}
          </div>
          <Section v-for="section in instanceSections" :id="`details:${itemKind}:${section.id}`" :key="section.id" :title="section.title" :default-open="section.open">
            <template #actions>
              <span v-tip="section.hint" class="section-hint"><Info :size="12" /></span>
            </template>
            <ValueTree :value="section.value" root :path="[section.source]" :loader="nodeLoader" :revision="inspected?.updatedAt ?? 0" />
          </Section>
          <Section v-if="inspected && inspected.bindings.length" :id="`details:${itemKind}:bindings`" title="Привязки" :count="inspected.bindings.length">
            <template #actions>
              <span v-tip="'Атрибуты шаблона: выражение и его текущее значение'" class="section-hint"><Info :size="12" /></span>
            </template>
            <div v-for="binding in inspected.bindings" :key="binding.key" class="binding">
              <div class="binding-head">
                <b>{{ binding.key }}</b>
                <code v-if="binding.source" v-tip="binding.reads.length ? `Читает: ${binding.reads.join(', ')}` : binding.source" class="binding-source">{{ binding.source }}</code>
              </div>
              <ValueTree :value="binding.value" root :path="['bindings', binding.key]" :loader="nodeLoader" :revision="inspected.updatedAt" />
            </div>
          </Section>
        </template>

        <template v-if="host">
          <div v-if="host.error" class="notice">
            <Info :size="13" /> {{ host.error }}
          </div>
          <Section v-for="section in host.sections" :id="`details:${section.key}`" :key="section.key" :title="SECTION_TITLES[section.key]">
            <template #actions>
              <span v-tip="SECTION_HINTS[section.key]" class="section-hint"><Info :size="12" /></span>
            </template>
            <ValueTree :value="section.value" root :path="[section.key]" :loader="loader" :revision="host.revision" />
          </Section>
        </template>

        <Section v-if="sources.length" id="details:sources" title="Получает от" :count="sources.length">
          <button v-for="item in sources" :key="item.key" v-tip="`${typePresentation(item.type).label} · перейти к узлу`" type="button" class="link" @click="selectDomain(item.key)">
            <ArrowDownToLine :size="11" class="arrow upstream" />
            <component :is="typePresentation(item.type).icon" :size="13" :color="typePresentation(item.type).color" />
            <span class="link-title">{{ item.title }}</span>
          </button>
        </Section>
        <Section v-if="dependents.length" id="details:dependents" title="Передаёт в" :count="dependents.length">
          <button v-for="item in dependents" :key="item.key" v-tip="`${typePresentation(item.type).label} · перейти к узлу`" type="button" class="link" @click="selectDomain(item.key)">
            <ArrowUpFromLine :size="11" class="arrow downstream" />
            <component :is="typePresentation(item.type).icon" :size="13" :color="typePresentation(item.type).color" />
            <span class="link-title">{{ item.title }}</span>
          </button>
        </Section>

        <Section v-if="facts.length" id="details:facts" title="Сведения" :default-open="false">
          <dl class="facts">
            <template v-for="fact in facts" :key="fact.label">
              <dt>{{ fact.label }}</dt>
              <dd v-tip="`${fact.about}\n${fact.value}`">
                {{ fact.value }}
              </dd>
            </template>
          </dl>
        </Section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.details { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: auto; }
.head { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; }
.head-icon { flex: none; margin-top: 2px; }
.head-text { flex: 1; min-width: 0; }
.name { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.badge { display: inline-flex; align-items: center; gap: 3px; max-width: 220px; overflow: hidden; padding: 0 6px; border-radius: 10px; background: var(--chip); font-size: 11px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); }
.pad { padding: 4px 8px; }
.binding { padding: 2px 0 4px; }
.binding-head { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.binding-source { overflow: hidden; color: var(--muted); font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; text-overflow: ellipsis; white-space: nowrap; }
.notice { display: flex; align-items: center; gap: 6px; margin: 4px 8px; padding: 4px 8px; border-radius: 4px; background: var(--warn-bg); }
.section-hint { display: inline-flex; color: var(--muted); }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 10px; margin: 0; }
.facts dt { color: var(--muted); }
.facts dd { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.link { display: flex; align-items: center; gap: 5px; width: 100%; height: 22px; padding: 0 4px; border: 0; border-radius: 3px; background: transparent; text-align: left; }
.link:hover { background: var(--hover); }
.link-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.arrow.upstream { color: var(--upstream); }
.arrow.downstream { color: var(--downstream); }
</style>

<script setup lang="ts">
import type { DomainNode } from '../../../protocol/protocol'
import type { EncodedValue } from '../../../protocol/value'
import type { FrameState } from '../connection'
import type { TreeNode } from '../tree-model'
import type { ValueLoader } from './ValueTree.vue'
import { ArrowDownToLine, ArrowUpFromLine, ExternalLink, Info, MousePointerClick, Repeat } from '@lucide/vue'
import { computed } from 'vue'
import { openEditor, panelState, requestHostValue } from '../connection'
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

const documentRef = computed(() => {
  if (domain.value) {
    return domain.value.document
  }
  const item = props.node?.component?.item
  return item ? { entityType: 'component-sfc', identity: item.identity } : null
})
const link = computed(() => editorLink(props.frame, documentRef.value))

const emptyReason = computed(() => {
  const selection = panelState.selection
  if (!props.node?.component || inspected.value) {
    return null
  }
  if (selection?.frameKey === props.frame.key && selection.reason === 'removed') {
    return 'Компонент размонтирован. Выберите его заново в дереве.'
  }
  return 'Загрузка props…'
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
          <div v-tip="node.component ? `${node.component.item.title ?? node.component.item.identity}\n${node.component.item.identity}` : node.title" class="name">
            {{ node.component?.item.title ?? node.component?.item.identity ?? node.title }}
          </div>
          <div class="badges">
            <span v-tip="'Тип'" class="badge">{{ type.label }}</span>
            <span v-if="node.subtitle" v-tip="'Имя runtime в композиции'" class="badge mono">{{ node.subtitle }}</span>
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

      <div class="sections">
        <Section v-if="node.component || (domain && isComponentRuntime(domain))" id="details:props" title="Входные props">
          <ValueTree v-if="inspected" :value="inspected.componentProps" root />
          <div v-else class="muted">
            {{ emptyReason ?? 'Раскройте компонент на странице, чтобы увидеть props.' }}
          </div>
        </Section>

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

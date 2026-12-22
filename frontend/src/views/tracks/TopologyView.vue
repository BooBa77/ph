<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { ApiError } from '@/api/errors'
import { subscribeTopologyEvents } from '@/api/events'
import {
  getTopologyControl,
  listTopologyGraph,
  rebuildTopology,
} from '@/api/topology'
import GeoMap from '@/components/tracks/GeoMap.vue'
import {
  formatTopologyLength,
  topologyFeatureKind,
  topologyFeatureObjectId,
  topologyFeatures,
  topologyFocusFeature,
  topologyNetworkLabel,
} from '@/components/tracks/topology-features'
import type { GeoFeature } from '@/types/geo'
import type {
  TopologyControl,
  TopologyGraph,
  TopologyNetwork,
} from '@/types/topology'

/**
 * Топология «Троп» — экраны автора и контролёра (22.12.2026).
 *
 * Экран автора доступен всем авторизованным: граф узлов и рёбер из
 * принятых треков, фильтр сетей и карточка выбранного узла/ребра. Экран
 * контролёра (`mode="control"`) — только топографу: та же карта плюс
 * диагностика и ручная пересборка; право проверяет сервер, экран показывает
 * его 403 как «доступно только топографам». Оба экрана живут на SSE:
 * пересборка графа после утверждения/удаления/смены типа приходит кадром и
 * снимок перечитывается. Автодетекта, 5/10 м, сезона и весов здесь нет.
 */
const props = withDefaults(
  defineProps<{ mode?: 'author' | 'control' }>(),
  { mode: 'author' },
)

const isControl = computed(() => props.mode === 'control')
const NETWORK_OPTIONS: readonly TopologyNetwork[] = ['main', 'ski']
const graph = ref<TopologyGraph | null>(null)
const control = ref<TopologyControl | null>(null)
const networks = ref<TopologyNetwork[]>(['main', 'ski'])
const selectedId = ref<string | null>(null)
const loading = ref(false)
const controlLoading = ref(false)
const loadError = ref<string | null>(null)
const controlError = ref<string | null>(null)
const denied = ref(false)
const rebuildBusy = ref(false)
const rebuildNotice = ref<string | null>(null)
const fullscreen = ref(false)
const lastUpdated = ref<Date | null>(null)

let graphRequest = 0
let controlRequest = 0
let stopEvents: (() => void) | null = null
let previousBodyOverflow = ''

const nodes = computed(() => graph.value?.nodes ?? [])
const edges = computed(() => graph.value?.edges ?? [])
const features = computed(() => topologyFeatures(nodes.value, edges.value))
/** Карта подводится к графу при каждой загрузке/пересборке. */
const focusFeature = computed(() => topologyFocusFeature(edges.value))
const selectedFeature = computed(
  () => features.value.find((feature) => feature.id === selectedId.value) ?? null,
)
const selectedNode = computed(() => {
  if (selectedId.value === null) return null
  if (topologyFeatureKind(selectedId.value) !== 'node') return null
  const id = topologyFeatureObjectId(selectedId.value)
  return nodes.value.find((node) => node.id === id) ?? null
})
const selectedEdge = computed(() => {
  if (selectedId.value === null) return null
  if (topologyFeatureKind(selectedId.value) !== 'edge') return null
  const id = topologyFeatureObjectId(selectedId.value)
  return edges.value.find((edge) => edge.id === id) ?? null
})
const summary = computed(() => graph.value?.summary ?? null)

function errorMessage(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

async function loadGraph(): Promise<void> {
  const request = ++graphRequest
  loading.value = true
  loadError.value = null
  try {
    const next = await listTopologyGraph({ networks: networks.value })
    if (request !== graphRequest) return
    graph.value = next
    lastUpdated.value = new Date()
    if (
      selectedId.value !== null &&
      !topologyFeatures(next.nodes, next.edges).some(
        (feature) => feature.id === selectedId.value,
      )
    ) {
      selectedId.value = null
    }
  } catch (problem) {
    if (request !== graphRequest) return
    loadError.value = errorMessage(problem, 'Не удалось загрузить топологию')
  } finally {
    if (request === graphRequest) loading.value = false
  }
}

async function loadControl(): Promise<void> {
  const request = ++controlRequest
  controlLoading.value = true
  controlError.value = null
  denied.value = false
  try {
    const next = await getTopologyControl()
    if (request !== controlRequest) return
    control.value = next
  } catch (problem) {
    if (request !== controlRequest) return
    if (problem instanceof ApiError && problem.status === 403) {
      denied.value = true
      control.value = null
    } else {
      controlError.value = errorMessage(
        problem,
        'Не удалось загрузить диагностику графа',
      )
    }
  } finally {
    if (request === controlRequest) controlLoading.value = false
  }
}

function refreshAfterEvent(): void {
  void loadGraph()
  if (isControl.value && !denied.value) void loadControl()
}

function onSelect(feature: GeoFeature): void {
  selectedId.value = feature.id
}

function clearSelection(): void {
  selectedId.value = null
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU')
}

function toggleFullscreen(): void {
  fullscreen.value = !fullscreen.value
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !fullscreen.value) return
  toggleFullscreen()
}

async function rebuild(): Promise<void> {
  if (rebuildBusy.value) return
  rebuildBusy.value = true
  rebuildNotice.value = null
  controlError.value = null
  try {
    await rebuildTopology()
    rebuildNotice.value = 'Граф пересобран'
    await Promise.all([loadGraph(), loadControl()])
  } catch (problem) {
    controlError.value = errorMessage(
      problem,
      'Не удалось пересобрать граф',
    )
  } finally {
    rebuildBusy.value = false
  }
}

function resetState(): void {
  stopEvents?.()
  stopEvents = null
  graph.value = null
  control.value = null
  selectedId.value = null
  loadError.value = null
  controlError.value = null
  denied.value = false
  rebuildNotice.value = null
  lastUpdated.value = null
}

async function start(): Promise<void> {
  resetState()
  if (isControl.value) {
    await loadControl()
    if (denied.value) return
  }
  await loadGraph()
  stopEvents = subscribeTopologyEvents(refreshAfterEvent)
}

watch(
  () => props.mode,
  () => {
    void start()
  },
)

watch(
  () => networks.value.join(','),
  () => {
    if (!denied.value) void loadGraph()
  },
)

watch(fullscreen, (value) => {
  if (value) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow
  }
})

onMounted(() => {
  void start()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  stopEvents?.()
  stopEvents = null
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = previousBodyOverflow
})
</script>

<template>
  <main class="flex flex-col gap-4" data-test="topology-page">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold text-text">
          {{ isControl ? 'Топология — экран контролёра' : 'Топология «Троп»' }}
        </h1>
        <p class="mt-1 max-w-2xl text-sm text-muted">
          Граф узлов и рёбер из принятых треков. Сети «Основная» и «Лыжная»
          не делят узлы; высоты и правило 5/10 м в граф не входят.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <RouterLink
          to="/tracks"
          class="rounded-xl border border-border px-3 py-2 text-sm font-medium text-text no-underline transition-colors hover:bg-surface"
          data-test="topology-back"
        >
          К тропам
        </RouterLink>
        <RouterLink
          v-if="!isControl && graph?.viewer.isController"
          to="/tracks/topology/control"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary no-underline transition-colors hover:bg-primary/5"
          data-test="topology-control-link"
        >
          Экран контролёра
        </RouterLink>
        <RouterLink
          v-if="isControl"
          to="/tracks/topology"
          class="rounded-xl border border-border px-3 py-2 text-sm font-medium text-text no-underline transition-colors hover:bg-surface"
          data-test="topology-author-link"
        >
          Экран автора
        </RouterLink>
      </div>
    </div>

    <section
      v-if="denied"
      class="flex flex-col items-start gap-2 rounded-2xl border border-border bg-surface p-4"
      data-test="topology-denied"
    >
      <p class="text-sm text-text">
        Экран контролёра доступен только топографам.
      </p>
      <RouterLink
        to="/tracks/topology"
        class="text-sm font-medium text-primary"
      >
        Открыть экран автора
      </RouterLink>
    </section>

    <template v-else>
      <section
        v-if="summary"
        class="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4"
        data-test="topology-summary"
      >
        <p class="text-sm text-text">
          Узлов:
          <span class="font-semibold" data-test="topology-summary-nodes">{{
            summary.nodes
          }}</span>
          · рёбер:
          <span class="font-semibold" data-test="topology-summary-edges">{{
            summary.edges
          }}</span>
          · длина:
          <span class="font-semibold" data-test="topology-summary-length">{{
            formatTopologyLength(summary.lengthMeters)
          }}</span>
        </p>
        <ul
          class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted"
          data-test="topology-network-summary"
        >
          <li
            v-for="item in summary.networks"
            :key="item.network"
            :data-test="`topology-network-summary-${item.network}`"
          >
            {{ topologyNetworkLabel(item.network) }}: {{ item.nodes }} узлов,
            {{ item.edges }} рёбер,
            {{ formatTopologyLength(item.lengthMeters) }}
          </li>
        </ul>
      </section>

      <section
        class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-surface px-4 py-3"
        data-test="topology-filter"
      >
        <span class="text-sm font-medium text-text">Сети:</span>
        <label
          v-for="network in NETWORK_OPTIONS"
          :key="network"
          class="flex cursor-pointer items-center gap-1.5 text-sm text-text"
        >
          <input
            v-model="networks"
            type="checkbox"
            :value="network"
            class="h-4 w-4 cursor-pointer accent-primary"
            :data-test="`topology-network-${network}`"
          />
          {{ topologyNetworkLabel(network) }}
        </label>
        <span v-if="loading" class="text-xs text-muted" data-test="topology-loading">
          Загружаю граф…
        </span>
        <span
          v-if="lastUpdated"
          class="text-xs text-muted"
          data-test="topology-live"
        >
          Живое обновление · {{ formatDate(lastUpdated.toISOString()) }}
        </span>
      </section>

      <p
        v-if="loadError"
        class="rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger"
        data-test="topology-error"
      >
        {{ loadError }}
      </p>

      <div
        :class="
          fullscreen
            ? 'fixed inset-0 z-[3000] h-screen w-screen bg-surface'
            : 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]'
        "
      >
        <div
          :class="fullscreen ? 'relative h-full min-w-0' : 'relative min-w-0'"
        >
          <GeoMap
            :features="features"
            :focus="focusFeature"
            :fullscreen="fullscreen"
            :selected="selectedFeature"
            @select="onSelect"
            @toggle-fullscreen="toggleFullscreen"
          />
        </div>

        <aside v-if="!fullscreen" class="flex min-w-0 flex-col gap-3">
          <section
            v-if="isControl"
            class="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4"
            data-test="topology-control-panel"
          >
            <h2 class="text-base font-semibold text-text">
              Диагностика графа
            </h2>
            <p
              v-if="controlLoading"
              class="text-sm text-muted"
              data-test="topology-control-loading"
            >
              Считаю диагностику…
            </p>
            <p
              v-if="controlError"
              class="text-sm text-danger"
              data-test="topology-control-error"
            >
              {{ controlError }}
            </p>
            <template v-if="control">
              <p class="text-sm text-text" data-test="topology-control-summary">
                Узлов: {{ control.summary.nodes }}, рёбер:
                {{ control.summary.edges }}, длина:
                {{ formatTopologyLength(control.summary.lengthMeters) }}
              </p>
              <p class="text-sm text-text" data-test="topology-control-end-nodes">
                Концов (степень 1): {{ control.endNodes }}
              </p>
              <p
                class="text-sm text-text"
                data-test="topology-control-branch-nodes"
              >
                Ветвлений (степень ≥ 3): {{ control.branchNodes }}
              </p>
              <p class="text-sm text-text" data-test="topology-control-loops">
                Петель: {{ control.selfLoopEdges }}
              </p>
              <p class="text-sm text-text" data-test="topology-control-degrees">
                Степени:
                {{
                  control.degrees.length > 0
                    ? control.degrees
                        .map((item) => `${item.degree} — ${item.nodes}`)
                        .join(', ')
                    : '—'
                }}
              </p>
              <ul
                v-if="control.summary.types.length > 0"
                class="flex flex-col gap-1 text-xs text-muted"
                data-test="topology-control-types"
              >
                <li
                  v-for="item in control.summary.types"
                  :key="item.type.code"
                >
                  {{ item.type.name }}: {{ item.edges }} рёбер,
                  {{ formatTopologyLength(item.lengthMeters) }}
                </li>
              </ul>
            </template>
            <button
              type="button"
              class="mt-1 self-start rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
              data-test="topology-rebuild"
              :disabled="rebuildBusy"
              @click="rebuild"
            >
              {{ rebuildBusy ? 'Пересобираю…' : 'Пересобрать граф' }}
            </button>
            <p
              v-if="rebuildNotice"
              class="text-sm text-text"
              data-test="topology-rebuild-notice"
            >
              {{ rebuildNotice }}
            </p>
          </section>

          <section
            class="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-surface p-4"
            data-test="topology-selection"
          >
            <template v-if="selectedNode">
              <div class="flex items-start justify-between gap-2">
                <h2 class="min-w-0 break-words text-base font-semibold text-text">
                  Узел #{{ selectedNode.id }}
                </h2>
                <button
                  type="button"
                  class="shrink-0 text-xs text-muted underline"
                  data-test="topology-selection-close"
                  @click="clearSelection"
                >
                  Снять
                </button>
              </div>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt class="text-muted">Сеть</dt>
                <dd class="text-text">
                  {{ topologyNetworkLabel(selectedNode.network) }}
                </dd>
                <dt class="text-muted">Степень</dt>
                <dd class="text-text">{{ selectedNode.degree }}</dd>
                <dt class="text-muted">Координаты</dt>
                <dd class="text-text">
                  {{ selectedNode.lat.toFixed(6) }},
                  {{ selectedNode.lng.toFixed(6) }}
                </dd>
                <dt class="text-muted">Развилка</dt>
                <dd class="text-text">
                  {{ selectedNode.forkId === null ? '—' : `#${selectedNode.forkId}` }}
                </dd>
                <dt class="text-muted">Создан</dt>
                <dd class="text-text">{{ formatDate(selectedNode.createdAt) }}</dd>
              </dl>
            </template>

            <template v-else-if="selectedEdge">
              <div class="flex items-start justify-between gap-2">
                <h2 class="min-w-0 break-words text-base font-semibold text-text">
                  Ребро #{{ selectedEdge.id }}
                </h2>
                <button
                  type="button"
                  class="shrink-0 text-xs text-muted underline"
                  data-test="topology-selection-close"
                  @click="clearSelection"
                >
                  Снять
                </button>
              </div>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt class="text-muted">Сеть</dt>
                <dd class="text-text">
                  {{ topologyNetworkLabel(selectedEdge.network) }}
                </dd>
                <dt class="text-muted">Тип</dt>
                <dd class="text-text">{{ selectedEdge.type.name }}</dd>
                <dt class="text-muted">Длина</dt>
                <dd class="text-text">
                  {{ formatTopologyLength(selectedEdge.lengthMeters) }}
                </dd>
                <dt class="text-muted">Узлы</dt>
                <dd class="break-words text-text">
                  #{{ selectedEdge.nodeAId }} — #{{ selectedEdge.nodeBId }}
                </dd>
                <dt class="text-muted">Создан</dt>
                <dd class="text-text">{{ formatDate(selectedEdge.createdAt) }}</dd>
              </dl>
            </template>

            <p v-else class="text-sm text-muted">
              Выберите узел или ребро на карте.
            </p>
          </section>
        </aside>
      </div>
    </template>
  </main>
</template>

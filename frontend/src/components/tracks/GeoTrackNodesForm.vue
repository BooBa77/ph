<script setup lang="ts">
import GeoMap from '@/components/tracks/GeoMap.vue'
import type {
  GeoTrackNodesFormApi,
  TrackNodeDraft,
} from '@/components/tracks/useGeoTrackNodesForm'
import type { GeoFeature, GeoForkMarker } from '@/types/geo'

/**
 * Секции «Узлы трека» формы «Новый трек» (25.12.2026).
 *
 * Каждая секция — место контакта нового трека с существующим: конец,
 * развилка, вершина или точка сегмента в круге 10 м. В ней только два
 * решения: «соединить» (вершина нового трека встаёт ровно в выбранную точку
 * существующего) и «не соединять» (геометрия остаётся как есть). «Пропустить»
 * и «не задан» здесь недоступны: без решения публикация не уходит.
 *
 * С 25.12.2026 внутри секции есть мини-карта (максимальный зум) и
 * кольцо в точке привязки, а заголовок говорит о положении узла на новом
 * треке и статусе: «Узел 1 — начало трека. Не присоединён».
 */
const props = withDefaults(
  defineProps<{
    form: GeoTrackNodesFormApi
    /** Объекты того же контекста нового трека — как на основной карте. */
    mapFeatures?: GeoFeature[]
    /** Развилки треков своей сети. */
    mapForks?: GeoForkMarker[]
    /** Добавляемый трек: его линия видна на мини-карте до публикации. */
    mapTrackLine?: { lat: number; lng: number }[][] | null
    /** Выбранный на основной карте объект — подсветка на мини-карте. */
    mapSelected?: GeoFeature | null
    /** Черновые точки трека: видны и на карте узла. */
    draftPoints?: { lat: number; lng: number; filled?: boolean }[]
  }>(),
  {
    mapFeatures: () => [],
    mapForks: () => [],
    mapTrackLine: null,
    mapSelected: null,
    draftPoints: () => [],
  },
)

const emit = defineEmits<{
  (event: 'select', feature: GeoFeature): void
  (event: 'select-fork', fork: GeoForkMarker): void
}>()

function kindLabel(node: TrackNodeDraft): string {
  if (node.kind === 'end') return `конец трека «${node.trackName}»`
  if (node.kind === 'fork') return `развилка трека «${node.trackName}»`
  if (node.kind === 'vertex') return `вершина трека «${node.trackName}»`
  return `точка на треке «${node.trackName}»`
}

function distanceLabel(distance: number): string {
  const rounded = distance < 10 ? distance.toFixed(1) : distance.toFixed(0)
  return `${rounded.replace('.', ',')} м`
}

/** Положение вершины нового трека: начало/конец трека или участка/середина. */
function positionLabel(node: TrackNodeDraft): string {
  const segments = props.form.baseSegments
  const points = segments[node.segmentIndex] ?? []
  const isFirst = node.segmentIndex === 0 && node.pointIndex === 0
  const isLast =
    node.segmentIndex === segments.length - 1 &&
    node.pointIndex === points.length - 1
  if (isFirst) return 'начало трека'
  if (isLast) return 'конец трека'
  if (node.pointIndex === 0) return 'начало участка'
  if (node.pointIndex === points.length - 1) return 'конец участка'
  return 'середина трека'
}

function statusLabel(node: TrackNodeDraft): string {
  if (node.decision === 'join') return 'Присоединён'
  if (node.decision === 'skip') return 'Не присоединён'
  return 'Решение не принято'
}

function statusClass(node: TrackNodeDraft): string {
  if (node.decision === 'join') return 'text-emerald-900'
  if (node.decision === 'skip') return 'text-red-900'
  return 'text-amber-900'
}

function sectionClass(node: TrackNodeDraft): string {
  if (node.decision === 'join') return 'border-emerald-500 bg-emerald-50'
  if (node.decision === 'skip') return 'border-red-400 bg-red-50'
  return 'border-amber-400 bg-amber-50'
}

function sectionBodyClass(node: TrackNodeDraft): string {
  if (node.decision === 'join') return 'border-emerald-300 bg-emerald-50/70'
  if (node.decision === 'skip') return 'border-red-300 bg-red-50/70'
  return 'border-amber-300 bg-amber-50/70'
}
</script>

<template>
  <div class="flex flex-col gap-2" data-test="geo-track-nodes">
    <section
      v-for="(node, index) in props.form.nodes"
      :key="node.key"
      class="overflow-hidden rounded-xl border"
      :class="sectionClass(node)"
      :data-test="`geo-form-track-node-${index}`"
      :data-kind="node.kind"
      :data-decision="node.decision ?? 'none'"
    >
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left"
        :aria-expanded="props.form.activeIndex === index"
        :data-test="`geo-form-track-node-toggle-${index}`"
        @click="props.form.activateNode(index)"
      >
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="flex min-w-0 flex-wrap items-baseline gap-2">
            <span class="text-sm font-semibold text-text">
              Узел {{ index + 1 }} — {{ positionLabel(node) }}.
            </span>
            <span
              class="text-xs font-medium"
              :class="statusClass(node)"
              :data-test="`geo-form-track-node-status-${index}`"
            >
              {{ statusLabel(node) }}
            </span>
          </span>
          <span
            class="text-xs text-muted"
            :data-test="`geo-form-track-node-target-${index}`"
          >
            {{ kindLabel(node) }} · {{ distanceLabel(node.distanceMeters) }}
          </span>
        </span>
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ props.form.activeIndex === index ? '▾' : '▸' }}
        </span>
      </button>

      <div
        v-if="props.form.activeIndex === index"
        class="flex flex-col gap-3 border-t px-3 py-3"
        :class="sectionBodyClass(node)"
        :data-test="`geo-form-track-node-body-${index}`"
      >
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors"
            :class="
              node.decision === 'join'
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-border bg-white text-text hover:border-primary'
            "
            :aria-pressed="node.decision === 'join'"
            :data-test="`geo-form-track-node-join-${index}`"
            @click="props.form.setDecision(node, 'join')"
          >
            Соединить
          </button>
          <button
            type="button"
            class="rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors"
            :class="
              node.decision === 'skip'
                ? 'border-red-500 bg-red-500 text-white'
                : 'border-border bg-white text-text hover:border-primary'
            "
            :aria-pressed="node.decision === 'skip'"
            :data-test="`geo-form-track-node-skip-${index}`"
            @click="props.form.setDecision(node, 'skip')"
          >
            Не соединять
          </button>
        </div>
        <div
          class="flex flex-col gap-1"
          :data-test="`geo-form-track-node-map-${index}`"
        >
          <span class="text-xs text-muted">Мини-карта узла</span>
          <GeoMap
            :features="props.mapFeatures"
            :forks="props.mapForks"
            :selected="props.mapSelected"
            :selected-fork="
              node.kind === 'fork' && node.forkId ? node.forkId : null
            "
            :draft-points="props.draftPoints"
            :draft-line="props.mapTrackLine"
            :focus-point="{ lat: node.target.lat, lng: node.target.lng }"
            focus-point-marker
            mini
            @select="emit('select', $event)"
            @select-fork="emit('select-fork', $event)"
          />
        </div>
      </div>
    </section>
  </div>
</template>

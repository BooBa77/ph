<script setup lang="ts">
import type {
  GeoTrackNodesFormApi,
  TrackNodeDraft,
} from '@/components/tracks/useGeoTrackNodesForm'

/**
 * Секции «Узлы трека» формы «Новый трек» (25.12.2026).
 *
 * Каждая секция — место контакта нового трека с существующим. В ней только
 * два решения: «соединить» (вершина нового трека встаёт ровно в выбранную
 * точку существующего) и «не соединять» (геометрия остаётся как есть).
 * «Пропустить» и «не задан» здесь недоступны: без решения публикация не
 * уходит. Это не форма развилки — `geo_track_forks` к узлам не привязана.
 */
const props = defineProps<{
  form: GeoTrackNodesFormApi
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

function statusLabel(node: TrackNodeDraft): string {
  if (node.decision === 'join') return 'Соединить'
  if (node.decision === 'skip') return 'Не соединять'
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
      <div class="flex flex-col gap-2 px-3 py-2">
        <div class="flex min-w-0 flex-wrap items-baseline gap-2">
          <span class="text-sm font-semibold text-text">
            Узел {{ index + 1 }} — {{ kindLabel(node) }}
          </span>
          <span class="text-xs text-muted">
            {{ distanceLabel(node.distanceMeters) }}
          </span>
          <span
            class="text-xs font-medium"
            :class="statusClass(node)"
            :data-test="`geo-form-track-node-status-${index}`"
          >
            {{ statusLabel(node) }}
          </span>
        </div>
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
      </div>
    </section>
  </div>
</template>

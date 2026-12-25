<script setup lang="ts">
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import GeoMap from '@/components/tracks/GeoMap.vue'
import ForkArmsIcon from '@/components/tracks/ForkArmsIcon.vue'
import {
  FORK_TYPE_CODE,
  type GeoTrackPointsFormApi,
} from '@/components/tracks/useGeoTrackPointsForm'
import { SKIP_TYPE_CODE } from '@/components/tracks/useGeoPointCreateForm'
import type { GeoFeature, GeoForkMarker, GeoType } from '@/types/geo'

/**
 * Секции точек трека в форме «Новый трек» (25.12.2026).
 *
 * Разметка повторяет секции «Новой точки»: заголовок с номером и статусом,
 * раскрыта всегда одна секция, тип, описание, фото/медиа и мини-карта с этой
 * точкой. Отличия трека: первым типом идёт «Развилка» (запись
 * `geo_track_forks`, переключатель лучей 3/4/6, без «Добавить фото»), а у
 * дубля координат обычный точечный тип запрещён.
 */
const props = withDefaults(
  defineProps<{
    form: GeoTrackPointsFormApi
    /** Точечные типы из справочника (без «Развилки»). */
    pointTypes: GeoType[]
    /** Объекты по текущему фильтру — как на основной карте. */
    mapFeatures?: GeoFeature[]
    /** Развилки треков в окне карты. */
    mapForks?: GeoForkMarker[]
    /** Добавляемый трек: его линия видна на мини-карте до публикации. */
    mapTrackLine?: { lat: number; lng: number }[][] | null
    /** Выбранный на основной карте объект — подсветка на мини-карте. */
    mapSelected?: GeoFeature | null
  }>(),
  {
    mapFeatures: () => [],
    mapForks: () => [],
    mapTrackLine: null,
    mapSelected: null,
  },
)

const emit = defineEmits<{
  (event: 'select', feature: GeoFeature): void
  (event: 'select-fork', fork: GeoForkMarker): void
}>()

const forkArms = [3, 4, 5, 6] as const

function forkArmsWord(arms: number): string {
  return arms === 5 || arms === 6 ? 'лучей' : 'луча'
}

/** Подпись «3 луча», «4 луча», «5 лучей», «6 лучей». */
function forkArmsLabel(arms: number): string {
  return `${arms} ${forkArmsWord(arms)}`
}

function pointTitle(
  draft: { entry: { name: string } },
  index: number,
): string {
  const number = `Точка ${index + 1}`
  const name = draft.entry.name.trim()
  if (name === '' || /^Точка\s*№?\s*\d+$/i.test(name)) return number
  return `${number} — ${name}`
}

function statusLabel(draft: {
  typeCode: string
  forkAutoSkipped: boolean
}): string {
  if (draft.forkAutoSkipped) return 'Развилка уже есть'
  if (draft.typeCode === '') return 'Тип не задан'
  if (draft.typeCode === SKIP_TYPE_CODE) return 'Пропустить'
  if (draft.typeCode === FORK_TYPE_CODE) return 'Развилка'
  return (
    props.pointTypes.find((type) => type.code === draft.typeCode)?.name ??
    draft.typeCode
  )
}

function sectionClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'border-red-400 bg-red-50'
  if (draft.typeCode === FORK_TYPE_CODE) return 'border-sky-500 bg-sky-50'
  if (draft.typeCode === '') return 'border-amber-400 bg-amber-50'
  return 'border-emerald-500 bg-emerald-50'
}

function sectionBodyClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'border-red-300 bg-red-50/70'
  if (draft.typeCode === FORK_TYPE_CODE) return 'border-sky-300 bg-sky-50/70'
  if (draft.typeCode === '') return 'border-amber-300 bg-amber-50/70'
  return 'border-emerald-300 bg-emerald-50/70'
}

function statusClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'text-red-900'
  if (draft.typeCode === FORK_TYPE_CODE) return 'text-sky-900'
  if (draft.typeCode === '') return 'text-amber-900'
  return 'text-emerald-900'
}
</script>

<template>
  <div class="flex flex-col gap-2" data-test="geo-track-points">
    <section
      v-for="(draft, index) in form.drafts"
      :key="draft.key"
      class="overflow-hidden rounded-xl border"
      :class="sectionClass(draft)"
      :data-test="`geo-form-track-point-${index}`"
      :data-filled="
        draft.typeCode === ''
          ? 'false'
          : draft.typeCode === SKIP_TYPE_CODE
            ? 'skipped'
            : 'true'
      "
      :data-type="draft.typeCode"
    >
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left"
        :aria-expanded="form.activeIndex === index"
        :data-test="`geo-form-track-point-toggle-${index}`"
        @click="form.activatePoint(index)"
      >
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="flex min-w-0 items-baseline gap-2">
            <span class="truncate text-sm font-semibold text-text">
              {{ pointTitle(draft, index) }}
            </span>
            <span
              class="shrink-0 text-xs"
              :class="statusClass(draft)"
              :data-test="`geo-form-track-point-status-${index}`"
            >
              {{ statusLabel(draft) }}
            </span>
          </span>
          <span
            v-if="draft.duplicate && draft.typeCode !== FORK_TYPE_CODE"
            class="text-xs text-red-900"
            :data-test="`geo-form-track-point-duplicate-${index}`"
          >
            Эта точка уже указана на карте
          </span>
          <span
            v-if="draft.forkAutoSkipped"
            class="text-xs text-red-900"
            :data-test="`geo-form-track-point-fork-duplicate-${index}`"
          >
            Развилка уже есть на треке «{{
              draft.forkMatch?.trackName ?? 'существующий трек'
            }}» — точка не создаётся
          </span>
        </span>
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ form.activeIndex === index ? '▾' : '▸' }}
        </span>
      </button>

      <div
        v-if="form.activeIndex === index"
        class="flex flex-col gap-3 border-t px-3 py-3"
        :class="sectionBodyClass(draft)"
        :data-test="`geo-form-track-point-body-${index}`"
      >
        <label class="flex flex-col gap-1 text-sm text-muted">
          Тип точки
          <select
            :value="draft.typeCode"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
            :data-test="`geo-form-track-point-type-${index}`"
            @change="form.onTypeChange(draft, $event)"
          >
            <!--
              Порядок владельца: «Развилка» первой, затем «пропустить», затем
              обычные точечные типы. «не задан» — скрытый placeholder
              выбранного значения, в раскрытом списке его нет.
            -->
            <option :value="FORK_TYPE_CODE">Развилка</option>
            <option :value="SKIP_TYPE_CODE">пропустить</option>
            <option value="" disabled hidden>не задан</option>
            <option
              v-for="type in props.pointTypes"
              :key="type.code"
              :value="type.code"
              :disabled="draft.duplicate"
            >
              {{ type.name }}
            </option>
          </select>
        </label>

        <p
          v-if="draft.duplicate && draft.typeCode !== FORK_TYPE_CODE"
          class="text-sm font-semibold text-red-900"
          :data-test="`geo-form-track-point-duplicate-body-${index}`"
        >
          Эта точка уже указана на карте
        </p>

        <p
          v-if="draft.forkAutoSkipped"
          class="text-sm font-semibold text-red-900"
          :data-test="`geo-form-track-point-fork-duplicate-body-${index}`"
        >
          Развилка уже есть на треке «{{
            draft.forkMatch?.trackName ?? 'существующий трек'
          }}» — новая точка-развилка не публикуется
        </p>

        <div
          v-if="draft.typeCode === FORK_TYPE_CODE"
          class="flex flex-col gap-2 rounded-xl border border-sky-300 bg-white/70 p-2"
          :data-test="`geo-form-track-point-fork-${index}`"
        >
          <span class="text-sm text-text">
            Форма развилки — {{ forkArmsLabel(draft.arms) }}
          </span>
          <!--
            Кнопки полностью круглые, без видимых подписей — только символ
            лучей; число лучей есть в подсказке, aria-label и подписи выше.
          -->
          <div
            class="flex flex-wrap items-center gap-2"
            role="radiogroup"
            :aria-label="`Форма развилки — ${forkArmsLabel(draft.arms)}`"
          >
            <label
              v-for="arms in forkArms"
              :key="arms"
              class="inline-flex cursor-pointer"
              :title="forkArmsLabel(arms)"
            >
              <input
                type="radio"
                class="sr-only"
                name="geo-track-fork-arms"
                :value="arms"
                :checked="draft.arms === arms"
                :data-test="`geo-form-track-point-arms-${index}-${arms}`"
                @change="form.onForkArmsChange(draft, $event)"
              />
              <span
                class="flex h-11 w-11 items-center justify-center rounded-full border-2 transition-colors"
                :class="
                  draft.arms === arms
                    ? 'border-sky-500 bg-sky-100 text-sky-900'
                    : 'border-border bg-white text-muted hover:border-primary'
                "
              >
                <ForkArmsIcon :arms="arms" :size="22" />
              </span>
              <span class="sr-only">{{ forkArmsLabel(arms) }}</span>
            </label>
          </div>
        </div>

        <label class="flex flex-col gap-1 text-sm text-muted">
          Описание
          <textarea
            v-model="draft.description"
            rows="3"
            maxlength="5000"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
            :data-test="`geo-form-track-point-description-${index}`"
          />
        </label>

        <div
          v-if="
            form.mediaLoading ||
            form.mediaItems.length > 0 ||
            form.mediaError ||
            draft.entry.audio.length + draft.entry.video.length > 0
          "
          class="flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-2"
          :data-test="`geo-form-track-point-media-${index}`"
        >
          <span class="text-xs text-muted">Медиа из KMZ</span>
          <span
            v-if="form.mediaLoading"
            class="text-xs text-muted"
            :data-test="`geo-form-track-point-media-loading-${index}`"
          >
            Загружаю медиа…
          </span>
          <p
            v-if="form.mediaError"
            class="text-xs text-danger"
            :data-test="`geo-form-track-point-media-error-${index}`"
          >
            {{ form.mediaError }}
          </p>
          <div
            v-for="item in form.mediaItems"
            :key="item.key"
            class="flex flex-col gap-1"
          >
            <span class="break-words text-xs text-muted">
              {{ item.kind === 'audio' ? 'Аудио' : 'Видео' }}: {{ item.name }}
            </span>
            <audio
              v-if="item.kind === 'audio'"
              :src="item.src"
              controls
              preload="metadata"
              class="w-full"
              :data-test="`geo-form-track-point-audio-${item.key}`"
            />
            <video
              v-else
              :src="item.src"
              controls
              preload="metadata"
              class="max-h-64 w-full rounded-lg"
              :data-test="`geo-form-track-point-video-${item.key}`"
            />
          </div>
        </div>

        <div class="flex flex-col gap-2 text-sm">
          <span class="text-muted">Фото</span>
          <span class="text-xs text-muted">
            {{
              draft.typeCode === FORK_TYPE_CODE
                ? 'Для развилки фото берётся из точки трека; свои добавлять не нужно.'
                : 'Клик по снимку — полный размер.'
            }}
          </span>
          <div
            v-if="draft.photos.length > 0"
            class="flex flex-wrap gap-2"
            :data-test="`geo-form-track-point-photos-list-${index}`"
          >
            <div
              v-for="(photo, photoIndex) in draft.photos"
              :key="photo.key"
              class="flex max-w-full flex-col items-center gap-1 rounded-xl border p-1.5"
              :class="
                draft.selectedPhotoKey === photo.key
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-white'
              "
              :data-test="`geo-form-track-point-photo-candidate-${index}-${photoIndex}`"
            >
              <div class="relative">
                <button
                  type="button"
                  class="block cursor-zoom-in"
                  :aria-label="`Открыть фото ${photo.name}`"
                  :data-test="`geo-form-track-point-photo-open-${index}-${photoIndex}`"
                  @click="form.openPhoto(photo)"
                >
                  <img
                    :src="photo.src"
                    :alt="photo.name"
                    class="h-20 w-20 rounded object-cover"
                  />
                </button>
                <label
                  class="absolute right-1 top-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border text-xs font-bold"
                  :class="
                    draft.selectedPhotoKey === photo.key
                      ? 'border-primary bg-primary text-white'
                      : 'border-border bg-surface/90 text-transparent'
                  "
                >
                  <input
                    type="checkbox"
                    class="sr-only"
                    :checked="draft.selectedPhotoKey === photo.key"
                    :data-test="`geo-form-track-point-photo-check-${index}-${photoIndex}`"
                    @change="form.onPhotoCheck(draft, photo, $event)"
                  />
                  ✓
                </label>
              </div>
            </div>
          </div>
          <label
            v-if="draft.typeCode !== FORK_TYPE_CODE"
            class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              class="sr-only"
              :data-test="`geo-form-track-point-photos-${index}`"
              @change="form.onPhotoImport(draft, $event)"
            />
            Добавить фото
          </label>
        </div>

        <div
          class="flex flex-col gap-1"
          :data-test="`geo-form-track-point-map-${index}`"
        >
          <span class="text-xs text-muted">Мини-карта с этой точкой</span>
          <GeoMap
            :features="props.mapFeatures"
            :forks="props.mapForks"
            :selected="props.mapSelected"
            :draft-points="form.markers"
            :draft-line="props.mapTrackLine"
            :draft-active-index="index"
            :focus-point="{ lat: draft.entry.lat, lng: draft.entry.lng }"
            mini
            @select="emit('select', $event)"
            @select-fork="emit('select-fork', $event)"
          />
        </div>
      </div>
    </section>

    <PhotoLightbox
      v-if="form.lightboxSrc !== null"
      :src="form.lightboxSrc"
      :alt="form.lightboxAlt"
      @close="form.closeLightbox"
    />
  </div>
</template>

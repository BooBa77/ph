<script setup lang="ts">
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import GeoMap from '@/components/tracks/GeoMap.vue'
import type { GeoPointCreateFormApi } from '@/components/tracks/useGeoPointCreateForm'
import { SKIP_TYPE_CODE } from '@/components/tracks/useGeoPointCreateForm'
import type { GeoFeature, GeoForkMarker, GeoType } from '@/types/geo'

/**
 * Форма «Новая точка» (24.12.2026) — только разметка.
 *
 * Состояние и разбор KMZ живут в `useGeoPointCreateForm` у страницы: так
 * черновые точки переживают пересоздание формы при переключении полного
 * экрана. Здесь — секции точек, поля, фото/медиа и общая кнопка публикации.
 */
const props = withDefaults(
  defineProps<{
    form: GeoPointCreateFormApi
    /** Точечные типы из справочника (без «Развилки»). */
    pointTypes: GeoType[]
    /** Публикация запрещена (например, автору после 38 дизлайков). */
    disabled?: boolean
    /**
     * Мини-карта в секции точки показывает не только черновые шарики, но и
     * окружающие объекты по текущему фильтру — как основная карта (25.12.2026).
     */
    mapFeatures?: GeoFeature[]
    /** Развилки треков в окне карты. */
    mapForks?: GeoForkMarker[]
    /** Выбранный на основной карте объект — подсветка на мини-карте. */
    mapSelected?: GeoFeature | null
  }>(),
  {
    disabled: false,
    mapFeatures: () => [],
    mapForks: () => [],
    mapSelected: null,
  },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select', feature: GeoFeature): void
  (event: 'select-fork', fork: GeoForkMarker): void
}>()

/** Размер файла в подписи загрузки: у больших KMZ видно, что читается. */
function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} МБ`
  return `${Math.max(1, Math.round(size / 1024))} КБ`
}

/**
 * Заголовок секции и шарика на карте — один и тот же номер.
 *
 * Номер всегда последовательный (`index + 1`), как у шарика: имя из файла
 * вроде «Точка 8» при порядке файла «Точка 25, Точка 1, …» иначе показывало
 * чужую нумерацию. Осмысленное имя точки добавляем после номера.
 */
function pointTitle(
  draft: { entry: { name: string } | null },
  index: number,
): string {
  const number = `Точка ${index + 1}`
  const name = draft.entry?.name.trim() ?? ''
  if (name === '' || /^Точка\s*№?\s*\d+$/i.test(name)) return number
  return `${number} — ${name}`
}

/**
 * Подпись статуса секции: не общее «Тип задан», а выбранный тип из
 * справочника; у пропущенной точки — «Пропустить».
 */
function statusLabel(draft: { typeCode: string }): string {
  if (draft.typeCode === '') return 'Тип не задан'
  if (draft.typeCode === SKIP_TYPE_CODE) return 'Пропустить'
  return (
    props.pointTypes.find((type) => type.code === draft.typeCode)?.name ??
    draft.typeCode
  )
}

/** Цвет секции: жёлтая без типа, зелёная с типом, красная пропущенная. */
function sectionClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'border-red-400 bg-red-50'
  if (draft.typeCode === '') return 'border-amber-400 bg-amber-50'
  return 'border-emerald-500 bg-emerald-50'
}

function sectionBodyClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'border-red-300 bg-red-50/70'
  if (draft.typeCode === '') return 'border-amber-300 bg-amber-50/70'
  return 'border-emerald-300 bg-emerald-50/70'
}

function statusClass(draft: { typeCode: string }): string {
  if (draft.typeCode === SKIP_TYPE_CODE) return 'text-red-900'
  if (draft.typeCode === '') return 'text-amber-900'
  return 'text-emerald-900'
}
</script>

<template>
  <div class="flex flex-col gap-3" data-test="geo-form-new-point">
    <fieldset
      class="flex flex-col gap-2 text-sm text-text"
      data-test="geo-form-source"
    >
      <legend class="text-muted">Источник точки</legend>
      <div class="flex flex-wrap gap-4">
        <label class="inline-flex items-center gap-1.5">
          <input
            :checked="form.source === 'file'"
            type="radio"
            value="file"
            data-test="geo-form-source-file"
            @change="form.setSource('file')"
          />
          KMZ/KML-файл
        </label>
        <label class="inline-flex items-center gap-1.5">
          <input
            :checked="form.source === 'link'"
            type="radio"
            value="link"
            data-test="geo-form-source-link"
            @change="form.setSource('link')"
          />
          Ссылка nakarte
        </label>
      </div>

      <label
        v-if="form.source === 'file'"
        class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
        data-test="geo-form-file-button"
      >
        <input
          type="file"
          accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml"
          class="sr-only"
          data-test="geo-form-file"
          @change="form.onFileChange"
        />
        Выбрать KMZ/KML-файл
      </label>
      <div v-else class="flex flex-wrap items-center gap-2">
        <input
          :value="form.link"
          type="url"
          placeholder="https://nakarte.me/#m=…&nktp=… или nktl=…"
          class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
          data-test="geo-form-link"
          @input="form.onLinkInput"
        />
        <a
          href="https://nakarte.me/"
          target="_blank"
          rel="noopener noreferrer"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
          data-test="geo-form-nakarte-site"
        >
          сайт nakarte.me
        </a>
      </div>

      <!-- Имя файла + количество точек в одну строку -->
      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted">
        <span v-if="form.source === 'file'" data-test="geo-form-file-name">
          {{
            form.sourceFile
              ? `Файл: ${form.sourceFile.name}`
              : 'Файл не выбран'
          }}
        </span>
        <span
          v-if="form.pointDrafts.length > 0"
          data-test="geo-form-points-count"
        >
          Точек в источнике: {{ form.pointDrafts.length }}.
        </span>
      </div>

      <div
        v-if="form.fileParsing"
        class="flex items-center gap-2 rounded-xl border border-primary/50 bg-primary/5 px-3 py-2 text-sm text-text"
        role="status"
        aria-live="polite"
        data-test="geo-form-file-loading"
      >
        <span
          class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent"
          aria-hidden="true"
        />
        <span class="break-words">
          Читаю файл{{ form.sourceFile ? ` — ${form.sourceFile.name}` : '' }}{{
            form.sourceFile ? ` (${fileSizeLabel(form.sourceFile.size)})` : ''
          }}…
        </span>
      </div>
      <p
        v-if="form.fileError"
        class="text-xs text-danger"
        data-test="geo-form-file-error"
      >
        {{ form.fileError }}
      </p>
      <p
        v-if="form.duplicateChecking"
        class="text-xs text-muted"
        data-test="geo-form-duplicate-checking"
      >
        Проверяю, нет ли точек на карте…
      </p>
      <p
        v-if="form.duplicateCheckError"
        class="text-xs text-danger"
        data-test="geo-form-duplicate-error"
      >
        {{ form.duplicateCheckError }}
      </p>
    </fieldset>

    <div
      v-if="form.pointDrafts.length > 0"
      class="flex flex-col gap-2"
      data-test="geo-form-points"
    >
      <section
        v-for="(draft, index) in form.pointDrafts"
        :key="draft.key"
        class="overflow-hidden rounded-xl border"
        :class="sectionClass(draft)"
        :data-test="`geo-form-point-${index}`"
        :data-filled="
          draft.typeCode === ''
            ? 'false'
            : draft.typeCode === SKIP_TYPE_CODE
              ? 'skipped'
              : 'true'
        "
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left"
          :aria-expanded="form.draftActiveIndex === index"
          :data-test="`geo-form-point-toggle-${index}`"
          @click="form.activatePoint(index)"
        >
          <!-- Номер секции совпадает с номером шарика на карте -->
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="flex min-w-0 items-baseline gap-2">
              <span class="truncate text-sm font-semibold text-text">
                {{
                  draft.entry
                    ? pointTitle(draft, index)
                    : 'Точка по ссылке'
                }}
              </span>
              <span
                class="shrink-0 text-xs"
                :class="statusClass(draft)"
                :data-test="`geo-form-point-status-${index}`"
              >
                {{ statusLabel(draft) }}
              </span>
            </span>
            <span
              v-if="draft.duplicate"
              class="text-xs text-red-900"
              :data-test="`geo-form-point-duplicate-${index}`"
            >
              Эта точка уже указана на карте
            </span>
          </span>
          <span class="shrink-0 text-xs text-muted" aria-hidden="true">
            {{ form.draftActiveIndex === index ? '▾' : '▸' }}
          </span>
        </button>

        <div
          v-if="form.draftActiveIndex === index"
          class="flex flex-col gap-3 border-t px-3 py-3"
          :class="sectionBodyClass(draft)"
          :data-test="`geo-form-point-body-${index}`"
        >
          <p
            v-if="draft.duplicate"
            class="text-sm font-semibold text-red-900"
            :data-test="`geo-form-point-duplicate-body-${index}`"
          >
            Эта точка уже указана на карте
          </p>
          <template v-else>
          <label class="flex flex-col gap-1 text-sm text-muted">
            Тип точки
            <select
              :value="draft.typeCode"
              class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
              :data-test="`geo-form-point-type-${index}`"
              @change="form.onTypeChange(draft, $event)"
            >
              <option :value="SKIP_TYPE_CODE">пропустить</option>
              <!--
                Placeholder выбранного значения, но не пункт списка: пока тип
                не выбран, в поле честно написано «не задан», а в раскрытом
                списке нужно выбрать тип или явно пропустить.
              -->
              <option value="" disabled hidden>не задан</option>
              <option
                v-for="type in props.pointTypes"
                :key="type.code"
                :value="type.code"
              >
                {{ type.name }}
              </option>
            </select>
          </label>

          <label class="flex flex-col gap-1 text-sm text-muted">
            Описание
            <textarea
              v-model="draft.description"
              rows="3"
              maxlength="5000"
              class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
              :data-test="`geo-form-point-description-${index}`"
            />
          </label>

          <div
            v-if="
              draft.entry &&
              (form.mediaLoading || form.mediaItems.length > 0 ||
                form.mediaError ||
                draft.entry.audio.length + draft.entry.video.length > 0)
            "
            class="flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-2"
            :data-test="`geo-form-point-media-${index}`"
          >
            <span class="text-xs text-muted">Медиа из KMZ</span>
            <span
              v-if="form.mediaLoading"
              class="text-xs text-muted"
              :data-test="`geo-form-point-media-loading-${index}`"
            >
              Загружаю медиа…
            </span>
            <p
              v-if="form.mediaError"
              class="text-xs text-danger"
              :data-test="`geo-form-point-media-error-${index}`"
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
                :data-test="`geo-form-point-audio-${item.key}`"
              />
              <video
                v-else
                :src="item.src"
                controls
                preload="metadata"
                class="max-h-64 w-full rounded-lg"
                :data-test="`geo-form-point-video-${item.key}`"
              />
            </div>
          </div>

          <div class="flex flex-col gap-2 text-sm">
            <span class="text-muted">Фото</span>
            <span class="text-xs text-muted">
              Клик по снимку — полный размер.
            </span>
            <div
              v-if="draft.photos.length > 0"
              class="flex flex-wrap gap-2"
              :data-test="`geo-form-point-photos-list-${index}`"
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
                :data-test="`geo-form-point-photo-candidate-${index}-${photoIndex}`"
              >
                <div class="relative">
                  <button
                    type="button"
                    class="block cursor-zoom-in"
                    :aria-label="`Открыть фото ${photo.name}`"
                    :data-test="`geo-form-point-photo-open-${index}-${photoIndex}`"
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
                      :data-test="`geo-form-point-photo-check-${index}-${photoIndex}`"
                      @change="form.onPhotoCheck(draft, photo, $event)"
                    />
                    ✓
                  </label>
                </div>
              </div>
            </div>
            <label
              class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                class="sr-only"
                :data-test="`geo-form-point-photos-${index}`"
                @change="form.onPhotoImport(draft, $event)"
              />
              Добавить фото
            </label>
          </div>
          </template>

          <div
            class="flex flex-col gap-1"
            :data-test="`geo-form-point-map-${index}`"
          >
            <span class="text-xs text-muted">Мини-карта с этой точкой</span>
            <GeoMap
              :features="props.mapFeatures"
              :forks="props.mapForks"
              :selected="props.mapSelected"
              :draft-points="form.markers"
              :draft-active-index="index"
              :focus-point="
                draft.entry
                  ? { lat: draft.entry.lat, lng: draft.entry.lng }
                  : null
              "
              mini
              @select="emit('select', $event)"
              @select-fork="emit('select-fork', $event)"
            />
          </div>
        </div>
      </section>
    </div>

    <p
      v-if="form.errorMessage"
      class="text-sm text-danger"
      data-test="geo-form-error"
    >
      {{ form.errorMessage }}
    </p>

    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        data-test="geo-form-submit"
        :disabled="form.busy || form.fileParsing || props.disabled"
        @click="form.publish"
      >
        {{ form.busy ? 'Публикую…' : 'Опубликовать' }}
      </button>
      <button
        type="button"
        class="rounded-xl border border-border px-3 py-2 text-sm text-text disabled:cursor-not-allowed disabled:opacity-50"
        data-test="geo-form-cancel"
        :disabled="form.busy"
        @click="emit('close')"
      >
        Отмена
      </button>
    </div>
  </div>

  <PhotoLightbox
    v-if="form.lightboxSrc !== null"
    :src="form.lightboxSrc"
    :alt="form.lightboxAlt"
    @close="form.closeLightbox"
  />
</template>

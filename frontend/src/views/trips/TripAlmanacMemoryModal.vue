<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import type { MentionOption } from '@/components/ui/MarkdownEditor.vue'
import SidebarIcon from '@/components/ui/SidebarIcon.vue'
import type { AlmanacEntry, AlmanacEntryPlace } from '@/types/diary'

/**
 * «Воспоминание» — инструмент-чат для записи в альманах (22.11.2026).
 *
 * С 12.12.2026 место вставки выбирается **здесь**, а не в секции: в самом
 * альманахе осталась одна кнопка «Добавить запись в альманах». Отсюда
 * устройство:
 *
 * - **одна запись на слот**: «до похода», на каждый день и «после» —
 *   по одной. Занятый слот открывается для дописывания: модалка сама
 *   подставляет текст, и «Сохранить» правит его, а не создаёт вторую;
 * - **«после похода» — это итоги и благодарности** (решение заказчика
 *   12.12.2026): у этого места свой плейсхолдер;
 * - **редактор как в чате**: одна рамка, поле ввода и «Отправить».
 *
 * **Фото (12.12.2026).** Кнопка «Изображение» как в Дневнике: `multiple`,
 * `image/*`. У нового воспоминания id записи ещё неизвестен, поэтому
 * выбранные файлы ждут в памяти модалки и уходят сразу после сохранения.
 * Лимит человека на поход общий с дневником: счётчик приходит из альманаха
 * (`countPersonPhotos`), где учтены и фото Дневника.
 *
 * Модалка — как у чек-листа покупок: затемнение, Escape, клик мимо карточки.
 */
const props = defineProps<{
  /** Свои воспоминания: по ним модалка узнаёт, какой слот уже занят. */
  entries?: AlmanacEntry[]
  /** Сколько дней в походе — столько слотов «День N». */
  dayCount?: number
  /**
   * Кого можно упомянуть (11.12.2026).
   *
   * Воспоминание — рассказ о людях, и «@Анна» в нём нужнее, чем в чате.
   * Список приходит один на все места вставки: и «до похода», и дни,
   * и «и подводя итоги».
   */
  participants?: MentionOption[]
  /** Сколько изображений у человека уже есть в походе (дневник + альманах). */
  photoCount?: number
  /** Предел изображений человека на поход — 10. */
  photoLimit?: number
  /** Идёт отправка: кнопка гаснет, закрытие не мешает. */
  busy?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  save: [payload: { place: AlmanacEntryPlace; body: string; files: File[] }]
  close: []
}>()

/**
 * Место записи: `before`, `day:N` или `after`. По умолчанию — «после»:
 * итоги и благодарности пишут чаще всего, и это конец альманаха.
 */
const placeValue = ref('after')

const placeOptions = computed(() => {
  const options: Array<{ value: string; label: string }> = [
    { value: 'before', label: 'До похода' },
  ]

  const last = props.dayCount ?? 0
  for (let day = 1; day <= last; day += 1) {
    const mine = findMemory('day', day)
    options.push({
      value: `day:${day}`,
      label: `День ${day}${mine ? ' · уже есть' : ''}`,
    })
  }

  const after = findMemory('after')
  options.push({
    value: 'after',
    label: `После похода — итоги и благодарности${after ? ' · уже есть' : ''}`,
  })

  return options
})

/** Своё воспоминание в слоте — из присланного родителем списка. */
function findMemory(
  placement: 'before' | 'day' | 'after',
  day?: number,
): AlmanacEntry | null {
  return (
    props.entries?.find(
      (entry) =>
        entry.kind === 'memory' &&
        entry.placement === placement &&
        (placement !== 'day' || entry.dayIndex === day),
    ) ?? null
  )
}

function currentPlace(): AlmanacEntryPlace {
  if (placeValue.value.startsWith('day:')) {
    return {
      placement: 'day',
      dayIndex: Number(placeValue.value.slice(4)),
    }
  }

  return { placement: placeValue.value as 'before' | 'after' }
}

const draft = ref('')
const entryId = ref<string | null>(null)

/**
 * Выбор места: занятый слот открывается для дописывания.
 *
 * Текст подставляется из своей записи этого слота; пустой слот — чистое
 * поле. Так требование «одна запись на день/до/после» соблюдается не
 * ошибкой 409, а понятным поведением.
 */
function syncFromPlace(): void {
  const place = currentPlace()
  const existing = findMemory(place.placement, place.dayIndex)
  entryId.value = existing?.id ?? null
  draft.value = existing?.body ?? ''
}

watch(placeValue, syncFromPlace, { immediate: true })

const placeholder = computed(() => {
  if (placeValue.value === 'after') return 'Итоги, благодарности…'
  if (placeValue.value === 'before') return 'Как готовились к походу…'
  return 'Как прошёл день…'
})

/** Выбранные, но ещё не отправленные файлы: id не нужен, пока нет записи. */
const photos = ref<Array<{ file: File; url: string }>>([])
const photoError = ref<string | null>(null)
const photoInput = ref<HTMLInputElement | null>(null)

const limit = computed(() => props.photoLimit ?? 10)
const used = computed(() => props.photoCount ?? 0)

/** Сколько ещё влезает с учётом уже выбранных в этой модалке. */
const remaining = computed(() =>
  Math.max(0, limit.value - used.value - photos.value.length),
)

const limitText = computed(() =>
  remaining.value > 0
    ? `Изображений: ${used.value + photos.value.length} из ${limit.value}. Можно добавить ещё ${remaining.value}.`
    : `Изображений: ${used.value + photos.value.length} из ${limit.value}. Лимит на поход исчерпан.`,
)

function pickPhotos(): void {
  photoError.value = null
  if (remaining.value <= 0 || props.busy) return
  photoInput.value?.click()
}

/** Выбор файлов: лишние не берём и говорим об этом словами. */
function onPhotosPicked(event: Event): void {
  const input = event.target as HTMLInputElement
  const picked = Array.from(input.files ?? [])
  // input чистим сразу: повторный выбор того же файла должен работать.
  input.value = ''
  if (picked.length === 0) return

  photoError.value = null

  const room = remaining.value
  const accepted = picked.slice(0, room)

  if (accepted.length < picked.length) {
    photoError.value =
      room > 0
        ? `Лимит — ${limit.value} изображений на поход. Добавлены только ${accepted.length}.`
        : `Лимит — ${limit.value} изображений на поход. Больше добавить нельзя.`
  }

  for (const file of accepted) {
    photos.value.push({ file, url: URL.createObjectURL(file) })
  }
}

function removePhoto(index: number): void {
  const [removed] = photos.value.splice(index, 1)
  if (removed) URL.revokeObjectURL(removed.url)
  photoError.value = null
}

function save(): void {
  const body = draft.value.trim()
  if (body.length === 0 || props.busy) return

  emit('save', {
    place: currentPlace(),
    body,
    files: photos.value.map((item) => item.file),
  })
}

/** Escape закрывает: привычка из остальных модалок проекта. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  for (const item of photos.value) URL.revokeObjectURL(item.url)
})
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="almanac-memory-title"
    data-test="almanac-memory-modal"
    @click.self="emit('close')"
  >
    <div class="flex w-full max-w-lg flex-col gap-3 rounded-2xl bg-surface p-4 shadow-xl">
      <div class="flex items-baseline justify-between gap-2">
        <h2 id="almanac-memory-title" class="text-lg font-semibold text-text">
          Воспоминание
        </h2>

        <button
          type="button"
          class="cursor-pointer text-xs text-muted underline transition-colors hover:text-text"
          data-test="almanac-memory-close"
          @click="emit('close')"
        >
          Закрыть
        </button>
      </div>

      <p v-if="error" class="text-sm text-red-600" data-test="almanac-memory-error">
        {{ error }}
      </p>

      <form class="flex flex-col gap-2" @submit.prevent="save">
        <label class="flex flex-col gap-1 text-xs text-muted">
          Место записи
          <select
            v-model="placeValue"
            class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
            data-test="almanac-memory-place"
          >
            <option
              v-for="option in placeOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>

        <p class="text-[11px] text-muted">
          Одна запись на день, «до похода» и «после». Занятое место
          открывается для дописывания.
        </p>

        <MarkdownEditor
          v-model="draft"
          :objects="false"
          :emoji="true"
          :participants="participants ?? []"
          min-height="8rem"
          :placeholder="placeholder"
          data-test="almanac-memory-input"
        />

        <!--
          «Изображение» как в Дневнике (12.12.2026): иконка, multiple,
          image/*. Фото у новой записи выбираются здесь, а уходят сразу
          после «Отправить» — id воспоминания до создания неизвестен.
        -->
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            title="Изображение"
            aria-label="Изображение"
            class="cursor-pointer rounded-lg border border-border bg-field p-1.5 text-text transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="remaining <= 0 || busy"
            data-test="almanac-memory-photo"
            @click="pickPhotos"
          >
            <span class="block h-4 w-4">
              <SidebarIcon name="image" />
            </span>
          </button>

          <input
            ref="photoInput"
            type="file"
            multiple
            accept="image/*"
            class="hidden"
            data-test="almanac-memory-photo-input"
            @change="onPhotosPicked"
          />

          <span class="text-[11px] text-muted" data-test="almanac-memory-photo-count">
            {{ limitText }}
          </span>
        </div>

        <p
          v-if="photoError"
          class="text-xs text-red-600"
          data-test="almanac-memory-photo-error"
        >
          {{ photoError }}
        </p>

        <ul v-if="photos.length > 0" class="flex flex-wrap gap-2">
          <li
            v-for="(photo, index) in photos"
            :key="photo.url"
            class="relative h-16 w-16 overflow-hidden rounded-xl border border-border"
            data-test="almanac-memory-photo-preview"
          >
            <img :src="photo.url" alt="" class="h-full w-full object-cover" />
            <button
              type="button"
              class="absolute right-0.5 top-0.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/60 text-xs leading-none text-white"
              aria-label="Убрать изображение"
              data-test="almanac-memory-photo-remove"
              @click="removePhoto(index)"
            >
              ×
            </button>
          </li>
        </ul>

        <button
          type="button"
          class="self-end cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!draft.trim() || busy"
          data-test="almanac-memory-save"
          @click="save"
        >
          {{ busy ? 'Отправляем…' : entryId ? 'Сохранить' : 'Отправить' }}
        </button>
      </form>
    </div>
  </div>
</template>

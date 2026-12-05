<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import { listTripTypes } from '@/api/trips'
import type { Trip } from '@/types/trips'
import { tripBadges, tripDatesText, tripStateLabel } from '@/utils/tripDisplay'

/**
 * Карточка похода в ленте.
 *
 * **Вся карточка — одна ссылка**, а не заголовок-ссылка плюс кнопка
 * «Открыть»: на телефоне палец не выбирает мелкие цели, а лишняя кнопка
 * в каждой карточке — это двадцать кнопок на экране. Вложенных ссылок нет,
 * поэтому карточка целиком может быть `RouterLink`.
 *
 * Имя похода — цель из справочника, а не анонс: так решил заказчик, и это
 * видно по тому, как поход называется в остальных местах. Анонс идёт
 * подписью под именем.
 *
 * **Тип похода приходит id-шником**, а подпись — из словаря: в ответе ленты
 * лежат `activityTypeIds`. Запрос за словарём один на всю ленту (кеш
 * в `api/trips.ts`), поэтому двадцать карточек не стоят двадцати запросов.
 */
const props = defineProps<{ trip: Trip }>()

const goalName = computed(() => props.trip.goalObject?.name ?? 'Без цели')
const goalType = computed(() => props.trip.goalObject?.type ?? null)
const dates = computed(() => tripDatesText(props.trip))
const badges = computed(() => tripBadges(props.trip))

/** Типы похода словами. Пусто — словарь не загрузился или типов нет. */
const typeLabels = ref<string[]>([])

onMounted(async () => {
  if (props.trip.activityTypeIds.length === 0) return

  try {
    const { types } = await listTripTypes()
    const labels = new Map(types.map((type) => [type.id, type.label]))

    typeLabels.value = props.trip.activityTypeIds
      .map((id) => labels.get(id))
      .filter((label): label is string => Boolean(label))
  } catch {
    // Без словаря тип не показываем: «тип 19» человеку ничего не говорит.
  }
})
</script>

<template>
  <RouterLink
    :to="{ name: 'trip', params: { id: trip.id } }"
    class="flex gap-3 rounded-xl border border-border bg-surface p-4 no-underline transition-colors hover:border-primary"
    data-test="trip-card"
  >
    <!--
      Фото похода (06.12.2026): квадрат 400×400, как аватарка похода.
      Без фото — заглушка: карточки в списках не должны прыгать по высоте,
      а пустой прямоугольник выглядит как сломанная картинка.
    -->
    <div
      class="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-border bg-field sm:h-20 sm:w-20"
    >
      <img
        v-if="trip.photoUrl"
        :src="trip.photoUrl"
        :alt="goalName"
        class="h-full w-full object-cover"
        loading="lazy"
        data-test="trip-card-photo"
      />

      <div
        v-else
        class="flex h-full w-full items-center justify-center text-xl text-muted"
        aria-hidden="true"
        data-test="trip-card-photo-empty"
      >
        ⌁
      </div>
    </div>

    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <h3 class="text-base font-medium text-text" data-test="trip-card-goal">
        {{ goalName }}
        <span v-if="goalType" class="text-xs font-normal text-muted"> · {{ goalType }}</span>
      </h3>

      <p
        v-if="trip.announcement"
        class="line-clamp-3 text-sm text-text"
        data-test="trip-card-announcement"
      >
        {{ trip.announcement }}
      </p>

      <p class="text-sm text-muted" data-test="trip-card-when">
        {{ tripStateLabel(trip) }}
        <template v-if="dates"> · {{ dates }}</template>
      </p>

      <p
        v-if="typeLabels.length > 0"
        class="text-sm text-muted"
        data-test="trip-card-types"
      >
        {{ typeLabels.join(' · ') }}
      </p>

      <ul v-if="badges.length > 0" class="flex flex-wrap gap-2">
        <li
          v-for="badge in badges"
          :key="badge"
          class="rounded-full border border-border px-2 py-0.5 text-xs text-muted"
          data-test="trip-card-badge"
        >
          {{ badge }}
        </li>
      </ul>
    </div>
  </RouterLink>
</template>

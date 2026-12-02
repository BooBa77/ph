<script setup lang="ts">
import { computed } from 'vue'

import type { PublicProfileTrip } from '@/api/users'
import PersonTripCard from '@/components/people/PersonTripCard.vue'

/**
 * Список походов в публичном разделе чужого профиля (02.12.2026).
 *
 * Один компонент на «Походы» и «Общие походы»: разница только в наборе
 * карточек и пустой подписи, и второй экземпляр разметки разошёлся бы
 * с первым на первой же правке. Порядок карточек задаёт сервер: сначала
 * то, что впереди или идёт сейчас, затем прошедшее. Здесь список только
 * разрезается на две группы — «Впереди и сейчас» и «Прошедшие», — чтобы
 * будущий поход не стоял в одном ряду с прошлогодним.
 *
 * Прошедший — это завершённый (`completedAt`) или тот, чей конец по датам
 * уже позади. Завершение необязательно: автор мог не нажать «Завершить»,
 * и поход с прошедшими датами всё равно прошедший.
 */
const props = defineProps<{
  trips: PublicProfileTrip[]
  /** Что сказать, когда походов нет: у двух разделов разные причины. */
  empty: string
}>()

function isPast(trip: PublicProfileTrip): boolean {
  if (trip.completedAt) return true
  if (!trip.endsAt) return false

  return new Date(trip.endsAt).getTime() < Date.now()
}

const upcoming = computed(() => props.trips.filter((trip) => !isPast(trip)))
const past = computed(() => props.trips.filter(isPast))
</script>

<template>
  <div class="flex flex-col gap-4" data-test="person-trips">
    <p v-if="trips.length === 0" class="text-sm text-muted" data-test="person-trips-empty">
      {{ empty }}
    </p>

    <template v-else>
      <section v-if="upcoming.length > 0" data-test="person-trips-upcoming">
        <h3 class="mb-2 text-sm font-medium text-muted">Впереди и сейчас</h3>

        <ul class="flex flex-col gap-2">
          <li v-for="trip in upcoming" :key="trip.id">
            <PersonTripCard :trip="trip" />
          </li>
        </ul>
      </section>

      <section v-if="past.length > 0" data-test="person-trips-past">
        <h3 class="mb-2 text-sm font-medium text-muted">Прошедшие</h3>

        <ul class="flex flex-col gap-2">
          <li v-for="trip in past" :key="trip.id">
            <PersonTripCard :trip="trip" />
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

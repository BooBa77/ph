<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import type { PublicProfileTrip } from '@/api/users'
import { TRIP_STATUS_LABELS } from '@/types/trips'
import { tripDatesText } from '@/utils/tripDisplay'

/**
 * Карточка похода в публичных разделах чужого профиля (02.12.2026).
 *
 * Это **не** карточка ленты (`TripCard`): здесь нет ни анонса, ни типов
 * активности, ни признаков вроде гитары — сервер в публичный раздел их не
 * отдаёт. Раздел отвечает на вопрос «куда и когда», поэтому в карточке
 * цель, даты, готовность и две отметки: организатор и коммерческий.
 * Цены и залога нет ни в данных, ни на экране.
 *
 * Завершённый поход подписывается «Завершённый», а не «Решено»: статус
 * подготовки не затирается завершением, и «Решено» у прошедшего похода
 * читалось бы как «ещё собираемся».
 */
const props = defineProps<{ trip: PublicProfileTrip }>()

const goalName = computed(() => props.trip.goalName ?? 'Без цели')
const dates = computed(() => tripDatesText(props.trip))
const stateLabel = computed(() =>
  props.trip.completedAt ? 'Завершённый' : TRIP_STATUS_LABELS[props.trip.status],
)
</script>

<template>
  <RouterLink
    :to="{ name: 'trip', params: { id: trip.id } }"
    class="flex flex-col gap-1 rounded-xl border border-border bg-surface p-3 no-underline transition-colors hover:border-primary"
    data-test="person-trip"
  >
    <p class="text-sm font-medium text-text" data-test="person-trip-goal">
      {{ goalName }}
      <span v-if="trip.goalType" class="text-xs font-normal text-muted">
        · {{ trip.goalType }}
      </span>
    </p>

    <p class="text-sm text-muted" data-test="person-trip-when">
      {{ stateLabel }}<template v-if="dates"> · {{ dates }}</template>
    </p>

    <p
      v-if="trip.isOrganizer || trip.isCommercial"
      class="flex flex-wrap gap-2 text-xs text-muted"
    >
      <span v-if="trip.isOrganizer" data-test="person-trip-organizer">организатор</span>
      <span v-if="trip.isCommercial" data-test="person-trip-commercial">коммерческий</span>
    </p>
  </RouterLink>
</template>

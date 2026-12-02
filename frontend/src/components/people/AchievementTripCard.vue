<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import type { PublicActivityTrip } from '@/api/users'
import { tripDatesText } from '@/utils/tripDisplay'

/**
 * Завершённый поход в разделе «Достижения» (03.12.2026).
 *
 * Заказчик: «Отображаем — тип, даты, цель. Кликабельна на сам поход, если
 * поход не доступен гостю, то тип, даты, „цель скрыта“». Поэтому карточка
 * показывает три строки в этом же порядке, а ссылкой становится целиком
 * только тогда, когда поход виден смотрящему (`canOpen`).
 *
 * **Закрытый поход не прячет участие.** Такая карточка остаётся в списке,
 * но без имени цели и без ссылки: гость узнаёт, что человек был в походе,
 * а не где именно. Открывать `/trips/:id` для закрытого похода бессмысленно —
 * маршрут всё равно не отдаст его постороннему.
 */
const props = defineProps<{ trip: PublicActivityTrip }>()

/** Тип похода словами. Нет словаря — честное «поход», а не пустая строка. */
const typesText = computed(() => props.trip.activityTypes.join(' · ') || 'поход')

const dates = computed(() => tripDatesText(props.trip) || 'даты не указаны')

const goalText = computed(() => {
  if (!props.trip.canOpen) return 'цель скрыта'

  return props.trip.goalName ?? 'Без цели'
})
</script>

<template>
  <component
    :is="trip.canOpen ? RouterLink : 'div'"
    v-bind="trip.canOpen ? { to: { name: 'trip', params: { id: trip.id } } } : {}"
    class="flex flex-col gap-1 rounded-xl border border-border bg-surface p-3 no-underline transition-colors"
    :class="trip.canOpen ? 'hover:border-primary' : ''"
    data-test="achievement-trip"
    :data-open="trip.canOpen"
  >
    <p class="text-sm font-medium text-text" data-test="achievement-trip-types">
      {{ typesText }}
    </p>

    <p class="text-sm text-muted" data-test="achievement-trip-dates">{{ dates }}</p>

    <p v-if="trip.canOpen" class="text-sm text-text" data-test="achievement-trip-goal">
      {{ goalText }}
    </p>
    <p v-else class="text-sm italic text-muted" data-test="achievement-trip-goal-hidden">
      {{ goalText }}
    </p>
  </component>
</template>

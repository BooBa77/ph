<script setup lang="ts">
import { RouterLink } from 'vue-router'

import type { FilterWatchSection } from '@/types/trips'
import { filterTripLine, filterTripMeta } from '@/utils/tripFilter'

/**
 * Секция правой колонки «походы по шаблону» (30.11.2026).
 *
 * Заказчик: «Отображение в правой колонке, аналогично уведомлениям об
 * изменениях свойств походов, сворачиваемые секции… появляется уведомление
 * с наименованием шаблона и числом походов, найденных по шаблону. При
 * раскрытии уведомления отображаются первые пять походов (кликабельные
 * строки), „…“ если походов >5, кнопка „Открыть список походов“».
 *
 * Поэтому разметка повторяет `NotificationSection`: та же карточка,
 * chevron, счётчик-бейдж, та же свёрнутость в `localStorage`. Отличие только
 * в содержимом: не карточки с действиями, а строки походов и переход
 * на «Анонсы» с этим фильтром.
 *
 * Данные приходят готовыми из `stores/filterWatch.ts`: здесь нет ни одного
 * запроса — иначе колонка считала бы то же самое второй раз.
 */
defineProps<{
  section: FilterWatchSection
  open: boolean
  /** Префикс `data-test`: колонка `rail`, мобильная панель — свой. */
  testPrefix: string
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <section
    class="flex flex-col gap-1 rounded-xl border border-border bg-surface p-2"
    :data-test="`${testPrefix}-section-${section.key}`"
  >
    <button
      type="button"
      class="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-bg"
      :aria-expanded="open"
      :data-test="`${testPrefix}-toggle-${section.key}`"
      @click="emit('toggle')"
    >
      <span class="shrink-0 text-xs text-muted" aria-hidden="true">
        {{ open ? '▾' : '▸' }}
      </span>

      <!--
        Только имя шаблона, без префикса (30.11.2026): «Фильтр: <имя>»
        занимало место в узкой колонке, а тип секции и так понятен по
        счётчику и строкам походов. В «Анонсах» на кнопке фильтра подпись
        осталась — там она отвечает на вопрос «что сейчас применено».
      -->
      <span class="min-w-0 truncate text-sm font-medium text-text">
        {{ section.name }}
      </span>

      <span
        class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
        :class="section.total > 0 ? 'bg-primary text-white' : 'bg-field text-muted'"
        :data-test="`${testPrefix}-count-${section.key}`"
      >
        {{ section.total }}
      </span>
    </button>

    <template v-if="open">
      <ul v-if="section.trips.length > 0" class="flex flex-col">
        <li v-for="trip in section.trips" :key="trip.id">
          <!--
            Две строки, а не одна: в колонке 352 px строка «даты · цель ·
            организатор» обрезалась бы на названии цели. Цель — сверху,
            даты и автор — мелким под ней; полный текст — в `title`.
          -->
          <RouterLink
            :to="{ name: 'trip', params: { id: trip.id } }"
            :title="filterTripLine(trip)"
            class="flex flex-col rounded-lg px-1 py-1 hover:bg-bg"
            :data-test="`${testPrefix}-watch-trip`"
          >
            <span class="truncate text-sm text-primary">
              {{ trip.goalObject?.name ?? 'Без цели' }}
            </span>
            <span class="truncate text-xs text-muted">
              {{ filterTripMeta(trip) }}
            </span>
          </RouterLink>
        </li>
      </ul>

      <p
        v-else
        class="px-1 text-xs text-muted"
        :data-test="`${testPrefix}-watch-empty`"
      >
        Под эти условия ничего не нашлось.
      </p>

      <!--
        «…» — знак «есть ещё», а не ссылка: продолжение списка живёт
        на «Анонсах», куда ведёт кнопка ниже.
      -->
      <p
        v-if="section.total > section.trips.length"
        class="px-1 text-sm leading-none text-muted"
        :data-test="`${testPrefix}-watch-more`"
      >
        …
      </p>

      <RouterLink
        :to="{ name: 'trips-announces', query: section.query }"
        class="self-start rounded-lg px-1 py-1 text-sm text-text underline-offset-2 hover:bg-bg hover:underline"
        :data-test="`${testPrefix}-watch-open`"
      >
        Открыть список походов
      </RouterLink>
    </template>
  </section>
</template>

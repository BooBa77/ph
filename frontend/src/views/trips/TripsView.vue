<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'

import SidebarIcon from '@/components/ui/SidebarIcon.vue'
import { useMobileMenuStore } from '@/stores/mobileMenu'
import { useOfflineStore } from '@/stores/offline'
import { useTripFilterStore } from '@/stores/tripFilter'

/**
 * Раздел «Походы»: рамка и навигация.
 *
 * Три раздела и три адреса: `/trips` — мои походы, `/trips/announces` —
 * анонсы других, `/trips/new` — создание. Раньше здесь было две ссылки
 * и «/trips» вёл на анонсы; заказчик сказал, что корень раздела должен
 * показывать **свои** походы, и это правильно: человек приходит сюда
 * за тем, что уже начал, а не за чужими планами.
 *
 * Это ссылки, а не кнопки: они меняют адрес, поэтому работают «назад»
 * в браузере, переживают перезагрузку и открываются в новой вкладке.
 *
 * **Кнопка вкладок похода** (26.10.2026). На телефоне вкладки похода
 * открываются своей кнопкой справа от заголовка раздела, а гамбургер
 * в шапке остаётся меню сайта. Кнопка есть только там, где вкладки
 * действительно положила страница похода: `menu.context` заполняется
 * в `TripView`, поэтому на «Моих походах», в анонсах и в создании её нет.
 */
const menu = useMobileMenuStore()
const offline = useOfflineStore()
const filter = useTripFilterStore()
const route = useRoute()

/**
 * Фильтр — только на «Анонсах»: у «Моих походов» его нет, в создании он
 * не нужен. Кнопка стоит **под** рядом разделов (замечание 29.11.2026)
 * и показывает применённый фильтр; рядом — список сохранённых. Сам
 * редактор раскрывается вместо ленты, а не поверх неё.
 */
const isAnnounces = computed(() => route.name === 'trips-announces')

/** Клик по названию: открыть редактор или свернуть его обратно. */
function toggleFilter(): void {
  if (filter.editorOpen) filter.closeEditor()
  else filter.openCurrent()
}

const LINK_CLASS =
  'rounded-xl border border-border bg-surface px-4 py-2 text-sm text-text no-underline transition-colors hover:border-primary'
const ACTIVE_CLASS = 'border-primary font-medium text-primary'
</script>

<template>
  <!--
    Здесь `<div>`, а не `<main>`: внутри этой рамки рендерится страница
    похода, и у неё свой `<main>` (TripView). Вложенный `<main>` — ошибка
    разметки (второй landmark внутри первого), её нашли замером при разборе
    мобильной вёрстки 26.10.2026.
  -->
  <div class="flex flex-col gap-6">
    <div class="flex items-center justify-between gap-2">
      <h1 class="text-3xl font-bold text-text">Походы</h1>

      <!--
        Вкладки похода — в этой же строке, справа от заголовка: место там
        есть, а в шапке кнопка занята меню сайта. На десктопе вкладки стоят
        строкой сверху, кнопка не нужна.
      -->
      <button
        v-if="menu.context"
        type="button"
        class="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm text-text transition-colors hover:border-primary md:hidden"
        data-test="trip-menu-button"
        @click="menu.openTrip()"
      >
        <span class="h-5 w-5 shrink-0"><SidebarIcon name="menu" /></span>
        <span>Разделы похода</span>
      </button>
    </div>

    <nav class="flex flex-wrap gap-2" aria-label="Разделы походов">
      <RouterLink
        to="/trips"
        :class="LINK_CLASS"
        exact-active-class="border-primary font-medium text-primary"
      >
        Мои походы
      </RouterLink>

      <!--
        В офлайне анонсы и создание недоступны: чужие походы не сохранены,
        а новый поход некуда отправить. Ссылка, ведущая на разворот guard'ом,
        хуже её отсутствия.
      -->
      <template v-if="offline.isOnline">
        <RouterLink to="/trips/announces" :class="LINK_CLASS" :active-class="ACTIVE_CLASS">
          Анонсы
        </RouterLink>

        <RouterLink to="/trips/new" :class="LINK_CLASS" :active-class="ACTIVE_CLASS">
          Создать поход
        </RouterLink>
      </template>
    </nav>

    <!--
      Кнопка фильтра — отдельной строкой под разделами. Левая часть
      открывает и сворачивает редактор (он заменяет ленту), шеврон —
      выпадающий список сохранённых фильтров. Применение любого пункта
      сворачивает редактор и показывает плашки.
    -->
    <div v-if="isAnnounces && offline.isOnline" class="relative flex w-fit max-w-full" data-test="filter-bar">
      <div class="flex max-w-full items-stretch overflow-hidden rounded-xl border border-border bg-surface">
        <button
          type="button"
          class="cursor-pointer border-0 bg-transparent px-4 py-2 text-sm text-text transition-colors hover:text-primary"
          data-test="filter-open"
          @click="toggleFilter"
        >
          Фильтр: {{ filter.appliedName }}
        </button>

        <button
          type="button"
          class="cursor-pointer border-0 border-l border-border bg-transparent px-3 py-2 text-sm text-text transition-colors hover:text-primary"
          aria-label="Список сохранённых фильтров"
          data-test="filter-menu-button"
          @click.stop="filter.menuOpen = !filter.menuOpen"
        >
          ▾
        </button>
      </div>

      <!-- Клик мимо списка закрывает его; слой ниже меню, но выше страницы. -->
      <div
        v-if="filter.menuOpen"
        class="fixed inset-0 z-30 cursor-default"
        @click="filter.menuOpen = false"
      />

      <ul
        v-if="filter.menuOpen"
        class="absolute left-0 top-full z-40 mt-1 max-h-80 w-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-lg"
        data-test="filter-menu"
      >
        <li class="px-2 py-1 text-xs text-muted">Мои фильтры</li>

        <li v-for="item in filter.filters" :key="item.id">
          <button
            type="button"
            class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2 py-2 text-left text-sm text-text transition-colors hover:bg-field"
            :data-test="`filter-menu-item-${item.id}`"
            @click="filter.applyFilter(item)"
          >
            <span class="truncate">{{ item.name }}</span>
            <span
              v-if="item.id === filter.appliedBaseId && filter.appliedMatchesBase"
              class="shrink-0 text-primary"
            >✓</span>
          </button>
        </li>

        <li v-if="filter.filters.length === 0" class="px-2 py-1 text-sm text-muted">
          Сохранённых пока нет
        </li>

        <li class="my-1 border-t border-border" />

        <li>
          <button
            type="button"
            class="w-full cursor-pointer rounded-lg border-0 bg-transparent px-2 py-2 text-left text-sm text-text transition-colors hover:bg-field"
            data-test="filter-menu-edit"
            @click="filter.openCurrent()"
          >
            Настроить текущий
          </button>
        </li>

        <li>
          <button
            type="button"
            class="w-full cursor-pointer rounded-lg border-0 bg-transparent px-2 py-2 text-left text-sm text-text transition-colors hover:bg-field"
            data-test="filter-menu-new"
            @click="filter.openNew()"
          >
            Новый фильтр
          </button>
        </li>
      </ul>
    </div>

    <p v-if="offline.isOffline" class="text-sm text-muted" data-test="trips-offline-note">
      Нет связи: открыт только текущий поход, остальные разделы появятся, когда связь вернётся.
    </p>

    <RouterView />
  </div>
</template>

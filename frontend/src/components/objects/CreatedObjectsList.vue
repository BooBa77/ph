<script setup lang="ts">
import { RouterLink } from 'vue-router'

import type { GeoObject } from '@/types/trips'
import { formatTripDate } from '@/utils/tripDisplay'

/**
 * Объекты, которые человек завёл сам (06.12.2026).
 *
 * Заказчик: «собираем список ссылок на созданные пользователем объекты типа
 * {дата создания + район + тип + название}». Один компонент на два места —
 * секцию «Мои объекты» в разделе и раздел «Объекты» чужого профиля:
 * формат строки обязан совпадать, иначе это две разные истории про одно.
 *
 * Строка ведёт в карточку объекта (`/objects?object=<id>`): выбранный объект
 * живёт в адресе, поэтому ссылку можно открыть в новой вкладке, и объект
 * откроется тот же. Признак `data-test` на строке — чтобы тесты различали
 * дату, район, тип и имя, а не сверяли всю строку целиком.
 *
 * Пустоту компонент рисует сам: у человека без объектов раздел выглядит
 * по-разному в двух местах («Мои объекты» в разделе не рисуется вовсе,
 * а в чужом профиле пункт меню просто не появляется), но `empty` нужен
 * на случай, если объекты удалили, пока страница была открыта.
 */
const props = defineProps<{
  objects: GeoObject[]
  loading?: boolean
  error?: string | null
  /** Что сказать, если созданных объектов нет вовсе. */
  empty?: string
}>()

/** Дата без выдумки: у объекта из импорта её нет, и это видно словами. */
function createdText(object: GeoObject): string {
  return object.createdAt ? formatTripDate(object.createdAt) : 'дата неизвестна'
}
</script>

<template>
  <p v-if="props.loading" class="text-sm text-muted" data-test="created-objects-loading">
    Загружаем объекты…
  </p>

  <p v-else-if="props.error" class="text-sm text-red-600" data-test="created-objects-error">
    {{ props.error }}
  </p>

  <p v-else-if="props.objects.length === 0" class="text-sm text-muted" data-test="created-objects-empty">
    {{ props.empty ?? 'Созданных объектов пока нет.' }}
  </p>

  <ul v-else class="max-h-64 space-y-0.5 overflow-y-auto" data-test="created-objects">
    <li v-for="object in props.objects" :key="object.id">
      <RouterLink
        :to="{ path: '/objects', query: { object: object.id } }"
        class="flex flex-wrap items-baseline gap-x-1.5 rounded-lg px-2 py-1.5 text-sm no-underline transition-colors hover:bg-bg"
        data-test="created-object"
      >
        <span class="text-xs text-muted" data-test="created-object-date">
          {{ createdText(object) }}
        </span>
        <span class="text-muted">·</span>
        <span class="text-muted" data-test="created-object-district">
          {{ object.parentName ?? 'район не указан' }}
        </span>
        <span class="text-muted">·</span>
        <span class="text-muted" data-test="created-object-type">{{ object.type }}</span>
        <span class="font-medium text-text" data-test="created-object-name">
          {{ object.name }}
        </span>
      </RouterLink>
    </li>
  </ul>
</template>

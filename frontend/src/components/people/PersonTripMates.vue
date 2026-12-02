<script setup lang="ts">
import { RouterLink } from 'vue-router'

import type { PublicProfileTripMate } from '@/api/users'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { formatTripDate } from '@/utils/tripDisplay'

/**
 * «Одногруппники» в публичном профиле человека (02.12.2026).
 *
 * Список считается сервером по завершённым походам, где оба шли, — то же
 * правило, что у одноимённой секции «Контактов» (`ContactsService`).
 * Поэтому здесь нет ни кнопок «Исключить», ни «Вернуть»: это чужой профиль,
 * и личные настройки владельца в публичный раздел не попадают.
 *
 * Строка ведёт в профиль одногруппника: из «с кем ходил» естественно
 * посмотреть «кто это».
 */
defineProps<{ mates: PublicProfileTripMate[]; empty: string }>()

/** «1 поход», «3 похода», «11 походов» — иначе «3 поход» читается ошибкой. */
function tripsText(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100

  if (mod10 === 1 && mod100 !== 11) return `${count} поход`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} похода`
  }

  return `${count} походов`
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p v-if="mates.length === 0" class="text-sm text-muted" data-test="person-mates-empty">
      {{ empty }}
    </p>

    <ul v-else class="flex flex-col gap-2" data-test="person-mates">
      <li v-for="mate in mates" :key="mate.userId">
        <RouterLink
          :to="{ name: 'person', params: { id: mate.userId } }"
          class="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 no-underline transition-colors hover:border-primary"
          data-test="person-mate"
        >
          <UserAvatar :src="mate.avatarUrl" :alt="mate.displayName" :size="40" />

          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="truncate text-sm text-text" data-test="person-mate-name">
              {{ mate.displayName }}
            </span>
            <span class="text-xs text-muted" data-test="person-mate-trips">
              {{ tripsText(mate.tripsCount) }} · последний {{ formatTripDate(mate.lastTripAt) }}
            </span>
          </span>
        </RouterLink>
      </li>
    </ul>
  </div>
</template>

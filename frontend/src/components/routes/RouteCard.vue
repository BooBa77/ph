<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  ROUTE_PACE_LABELS,
  ROUTE_SEASON_LABELS,
  type RouteDto,
} from '@/types/routes'
import {
  plainRouteDescription,
  routeDaysLabel,
  routeMovementLabels,
  routeVisitsLabel,
} from '@/utils/routes'
import type { MentionNames } from '@/utils/markdown'

/**
 * Карточка маршрута в списке.
 *
 * Показывает то, по чему выбирают маршрут: типы движения, дни, темп и сезон,
 * автора, рейтинг и посещаемость. Описание — коротким текстом без markdown:
 * полный текст с объектами читается уже в карточке маршрута.
 */
const props = defineProps<{
  route: RouteDto
  /** Имена объектов описания: без них в превью осталось бы «объект 716». */
  objectNames?: MentionNames
}>()

const movementLabels = computed(() => routeMovementLabels(props.route.movementTypes))
const excerpt = computed(() =>
  plainRouteDescription(props.route.description, props.objectNames ?? {}, 150),
)
</script>

<template>
  <article
    class="flex h-full min-w-0 flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
    data-test="route-card"
  >
    <div class="flex items-start justify-between gap-3">
      <RouterLink
        :to="{ name: 'route-detail', params: { id: route.id } }"
        class="min-w-0 break-words text-lg font-semibold text-text no-underline transition-colors hover:text-primary"
        data-test="route-card-name"
      >
        {{ route.name }}
      </RouterLink>

      <span
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-field px-2 py-0.5 text-sm"
        data-test="route-card-rating"
      >
        <span class="text-emerald-700" data-test="route-card-likes">
          <span aria-hidden="true">👍</span> {{ route.likes }}
        </span>
        <span class="text-red-700" data-test="route-card-dislikes">
          <span aria-hidden="true">👎</span> {{ route.dislikes }}
        </span>
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted" data-test="route-card-tags">
      <span
        v-for="label in movementLabels"
        :key="label"
        class="rounded-full border border-border bg-field px-2 py-0.5 text-text"
        data-test="route-card-movement"
      >
        {{ label }}
      </span>
      <span class="rounded-full border border-border px-2 py-0.5" data-test="route-card-days">
        {{ routeDaysLabel(route.daysCount) }}
      </span>
      <span class="rounded-full border border-border px-2 py-0.5" data-test="route-card-pace">
        {{ ROUTE_PACE_LABELS[route.pace] }}
      </span>
      <span class="rounded-full border border-border px-2 py-0.5" data-test="route-card-season">
        {{ ROUTE_SEASON_LABELS[route.season] }}
      </span>
      <span
        v-if="route.hasTents"
        class="rounded-full border border-border bg-field px-2 py-0.5 text-text"
        data-test="route-card-tents"
      >
        с палатками
      </span>
    </div>

    <p
      v-if="excerpt"
      class="line-clamp-2 min-w-0 break-words text-sm text-muted"
      data-test="route-card-excerpt"
    >
      {{ excerpt }}
    </p>

    <div
      class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted"
    >
      <RouterLink
        :to="{ name: 'person', params: { id: route.author.id } }"
        class="inline-flex min-w-0 items-center gap-1.5 text-muted no-underline transition-colors hover:text-primary"
        data-test="route-card-author"
      >
        <UserAvatar
          :src="route.author.avatarUrl"
          :alt="route.author.displayName"
          :size="20"
        />
        <span class="min-w-0 truncate">{{ route.author.displayName }}</span>
      </RouterLink>

      <span class="flex flex-wrap items-center gap-x-3 gap-y-1" data-test="route-card-stats">
        <span data-test="route-card-visits">{{ routeVisitsLabel(route.visitsCount) }}</span>
        <span data-test="route-card-tracks">треков: {{ route.tracksCount }}</span>
      </span>
    </div>
  </article>
</template>

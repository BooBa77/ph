<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import { deleteRoute, getRoute } from '@/api/routes'
import RouteRating from '@/components/routes/RouteRating.vue'
import RouteTracksSection from '@/components/routes/RouteTracksSection.vue'
import RouteVisits from '@/components/routes/RouteVisits.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  ROUTE_PACE_LABELS,
  ROUTE_SEASON_LABELS,
  type RouteDto,
  type RouteRatingDto,
} from '@/types/routes'
import {
  extractObjectIds,
  markdownToHtml,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import {
  routeDaysLabel,
  routeMovementLabels,
  routeVisitsLabel,
} from '@/utils/routes'
import { formatTripDate } from '@/utils/tripDisplay'

/**
 * Карточка маршрута (21.12.2026).
 *
 * Всё, что видно на экране, приходит из `RouteDto` и двух секций с
 * собственными правами: рейтинг голосует от имени смотрящего, прохождения
 * показывают кнопку только при `canMarkVisited`, треки дают форму лишь автору.
 * После изменения прохождений или треков перечитываем карточку — счётчики в
 * шапке не должны отставать от секций.
 */
const pageRoute = useRoute()
const router = useRouter()

const route = ref<RouteDto | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)

const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

const deleteArmed = ref(false)
const deleteSaving = ref(false)
const deleteError = ref<string | null>(null)

const routeId = computed(() =>
  typeof pageRoute.params.id === 'string' ? pageRoute.params.id : '',
)

const trackNotice = computed(() =>
  typeof pageRoute.query.trackError === 'string'
    ? pageRoute.query.trackError
    : null,
)

const movementLabels = computed(() =>
  route.value ? routeMovementLabels(route.value.movementTypes) : [],
)

const descriptionHtml = computed(() =>
  route.value ? markdownToHtml(route.value.description, names.value, links.value) : '',
)

async function resolveObjects(description: string): Promise<void> {
  const ids = extractObjectIds(description)
  if (ids.length === 0) return

  try {
    const objects = await listObjectsByIds(ids)
    names.value = {
      ...names.value,
      ...Object.fromEntries(
        objects.map((object) => [objectToken(object.id), object.name]),
      ),
    }
    links.value = {
      ...links.value,
      ...Object.fromEntries(
        objects
          .filter((object) => object.url)
          .map((object) => [objectToken(object.id), object.url as string]),
      ),
    }
  } catch {
    // Описание читается и без подписей объектов: останутся токены.
  }
}

async function load(): Promise<void> {
  deleteArmed.value = false
  deleteError.value = null

  if (!/^\d+$/.test(routeId.value)) {
    route.value = null
    error.value = 'Маршрут не найден'
    return
  }

  isLoading.value = true
  error.value = null

  try {
    const found = await getRoute(routeId.value)
    route.value = found
    await resolveObjects(found.description)
  } catch (problem) {
    route.value = null
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось загрузить маршрут. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }
}

/** Обновить шапку и счётчики после действия в секции. */
async function refreshRoute(): Promise<void> {
  if (route.value === null) return

  try {
    route.value = await getRoute(routeId.value)
  } catch {
    // Секция уже показала своё действие; шапка догонит при следующем входе.
  }
}

function applyRating(value: RouteRatingDto): void {
  if (route.value === null) return
  route.value.rating = value.rating
  route.value.myVote = value.myVote
}

function armDelete(): void {
  deleteArmed.value = true
  deleteError.value = null
}

function cancelDelete(): void {
  deleteArmed.value = false
  deleteError.value = null
}

async function submitDelete(): Promise<void> {
  if (deleteSaving.value || route.value === null) return

  deleteSaving.value = true
  deleteError.value = null

  try {
    await deleteRoute(route.value.id)
    await router.replace({ name: 'routes' })
  } catch (problem) {
    deleteError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось удалить маршрут. Попробуй ещё раз.'
  } finally {
    deleteSaving.value = false
  }
}

watch(
  routeId,
  () => {
    names.value = {}
    links.value = {}
    void load()
  },
  { immediate: true },
)
</script>

<template>
  <section class="flex min-w-0 flex-col gap-4" data-test="route-detail">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <RouterLink
        :to="{ name: 'routes' }"
        class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
        data-test="route-detail-back"
      >
        ← Все маршруты
      </RouterLink>

      <div v-if="route && route.canEdit" class="flex flex-wrap items-center gap-2">
        <RouterLink
          :to="{ name: 'route-edit', params: { id: route.id } }"
          class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text no-underline transition-colors hover:border-primary"
          data-test="route-detail-edit"
        >
          Править
        </RouterLink>

        <template v-if="!deleteArmed">
          <button
            type="button"
            class="cursor-pointer text-sm text-muted underline transition-colors hover:text-red-600"
            data-test="route-detail-delete"
            @click="armDelete"
          >
            Удалить
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-red-600 bg-red-50 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50"
            :disabled="deleteSaving"
            data-test="route-detail-delete-confirm"
            @click="submitDelete"
          >
            {{ deleteSaving ? 'Удаляем…' : 'Точно удалить?' }}
          </button>
          <button
            type="button"
            class="cursor-pointer text-sm text-muted underline"
            :disabled="deleteSaving"
            data-test="route-detail-delete-cancel"
            @click="cancelDelete"
          >
            Отмена
          </button>
        </template>
      </div>
    </div>

    <p v-if="deleteError" class="text-sm text-red-600" data-test="route-detail-delete-error">
      {{ deleteError }}
    </p>

    <p v-if="isLoading && route === null" class="text-sm text-muted" data-test="route-detail-loading">
      Загружаем маршрут…
    </p>

    <div v-else-if="error" class="flex flex-col items-start gap-2" data-test="route-detail-error">
      <p class="text-sm text-red-600">{{ error }}</p>
      <RouterLink
        :to="{ name: 'routes' }"
        class="rounded-xl border border-border bg-field px-3 py-2 text-sm text-text no-underline transition-colors hover:border-primary"
      >
        К списку маршрутов
      </RouterLink>
    </div>

    <template v-else-if="route">
      <header class="flex min-w-0 flex-col gap-2">
        <h1 class="min-w-0 break-words text-2xl font-bold text-text" data-test="route-detail-name">
          {{ route.name }}
        </h1>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <RouterLink
            :to="{ name: 'person', params: { id: route.author.id } }"
            class="inline-flex min-w-0 items-center gap-1.5 text-muted no-underline transition-colors hover:text-primary"
            data-test="route-detail-author"
          >
            <UserAvatar
              :src="route.author.avatarUrl"
              :alt="route.author.displayName"
              :size="24"
            />
            <span class="min-w-0 break-words">{{ route.author.displayName }}</span>
          </RouterLink>
          <span>создан {{ formatTripDate(route.createdAt) }}</span>
          <span data-test="route-detail-visits">
            {{ routeVisitsLabel(route.visitsCount) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted" data-test="route-detail-tags">
          <span
            v-for="label in movementLabels"
            :key="label"
            class="rounded-full border border-border bg-field px-2 py-0.5 text-text"
            data-test="route-detail-movement"
          >
            {{ label }}
          </span>
          <span class="rounded-full border border-border px-2 py-0.5" data-test="route-detail-days">
            {{ routeDaysLabel(route.daysCount) }}
          </span>
          <span class="rounded-full border border-border px-2 py-0.5">
            {{ ROUTE_PACE_LABELS[route.pace] }}
          </span>
          <span class="rounded-full border border-border px-2 py-0.5">
            {{ ROUTE_SEASON_LABELS[route.season] }}
          </span>
          <span class="rounded-full border border-border px-2 py-0.5">
            треков: {{ route.tracksCount }}
          </span>
        </div>
      </header>

      <p
        v-if="trackNotice"
        class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        data-test="route-detail-track-notice"
      >
        {{ trackNotice }}
      </p>

      <section class="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
        <h2 class="text-base font-semibold text-text">Описание</h2>
        <div
          v-if="route.description.trim().length > 0"
          class="markdown min-w-0 break-words text-sm text-text"
          data-test="route-detail-description"
          v-html="descriptionHtml"
        />
        <p v-else class="text-sm text-muted" data-test="route-detail-description-empty">
          Описание не заполнено.
        </p>
      </section>

      <RouteRating
        :route-id="route.id"
        :rating="route.rating"
        :my-vote="route.myVote"
        @updated="applyRating"
      />

      <RouteVisits :route-id="route.id" @changed="refreshRoute" />

      <RouteTracksSection :route-id="route.id" @changed="refreshRoute" />
    </template>
  </section>
</template>

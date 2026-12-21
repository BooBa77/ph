<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import { getRoute, getRouteTracks } from '@/api/routes'
import { createTrip } from '@/api/trips'
import TripForm from '@/components/trips/TripForm.vue'
import type {
  TripFormPrefill,
  TripFormSourceRoute,
} from '@/components/trips/TripForm.vue'
import type { CreateTripRequest, GeoObject } from '@/types/trips'
import { extractObjectIds } from '@/utils/markdown'

/**
 * Создание похода — отдельная страница, а не панель в списке.
 *
 * Сама форма живёт в `TripForm`: она одна на создание и на правку, а здесь
 * остаётся только то, чем эти два случая различаются — запрос и куда идти
 * после него.
 *
 * **Поход на основе маршрута (21.12.2026).** С карточки маршрута сюда
 * приходит `?routeId=…`: страница читает маршрут и его треки, передаёт
 * форме готовое описание с объектами (имена подставит сама форма),
 * название маршрута в анонс и первую упомянутую цель, а в тело запроса —
 * `routeId`. Треки копирует бэкенд в той же транзакции; форме они
 * показываются списком, чтобы человек видел, что переедет в поход.
 * Даты пользователь выбирает сам: форма открывается в «Решено» с пустыми
 * датами.
 *
 * Организатором становится владелец токена: поля с организатором в форме
 * нет намеренно, и бэкенд лишнее поле отбивает 400-м.
 */
const router = useRouter()
const pageRoute = useRoute()

const isSubmitting = ref(false)
const submitError = ref<string | null>(null)

const routeLoading = ref(false)
const routeProblem = ref<string | null>(null)
const loadedRouteId = ref<string | null>(null)
const routeName = ref<string | null>(null)
const routeMapUrl = ref<string | null>(null)
const prefill = ref<TripFormPrefill | null>(null)
const sourceRoute = ref<TripFormSourceRoute | null>(null)

const routeId = computed<string | null>(() => {
  // В тестах компонента роутера может не быть вовсе.
  const raw = pageRoute?.query?.routeId
  return typeof raw === 'string' && /^\d+$/.test(raw) ? raw : null
})

/**
 * Загрузить маршрут-основу. Ошибка не блокирует обычное создание похода:
 * показываем сообщение и пустую форму, чтобы человек не остался на голом
 * экране, если маршрут успели удалить.
 */
async function loadRoute(id: string | null): Promise<void> {
  loadedRouteId.value = null
  routeName.value = null
  routeMapUrl.value = null
  prefill.value = null
  sourceRoute.value = null
  routeProblem.value = null

  if (id === null) return

  routeLoading.value = true

  try {
    const [route, tracks] = await Promise.all([
      getRoute(id),
      getRouteTracks(id),
    ])

    let goal: GeoObject | null = null
    const objectIds = extractObjectIds(route.description)
    if (objectIds.length > 0) {
      try {
        const objects = await listObjectsByIds([objectIds[0]!])
        goal = objects[0] ?? null
      } catch {
        // Справочник не ответил — цель выберет сам человек.
      }
    }

    loadedRouteId.value = route.id
    routeName.value = route.name
    routeMapUrl.value = tracks.mapUrl
    prefill.value = {
      announcement: route.name,
      routeText: route.description,
      goal,
      // «Осталось выбрать даты»: решённый поход показывает поля начала и
      // конца, а не месяцы прогноза.
      status: 'decided',
    }
    sourceRoute.value = {
      id: route.id,
      name: route.name,
      tracks: tracks.tracks.map((track) => ({
        name: track.name,
        movementType: track.movementType,
      })),
    }
  } catch (problem) {
    routeProblem.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось загрузить маршрут — можно создать обычный поход'
  } finally {
    routeLoading.value = false
  }
}

watch(routeId, (id) => void loadRoute(id), { immediate: true })

async function submit(payload: CreateTripRequest) {
  isSubmitting.value = true
  submitError.value = null

  try {
    const trip = await createTrip(
      loadedRouteId.value
        ? { ...payload, routeId: loadedRouteId.value }
        : payload,
    )

    // Сразу уходим в поход: создание — это начало работы с ним, а не отчёт
    // о выполненном действии. Карточка «Поход создан» с кнопкой «Создать ещё»
    // только мешала — заказчик убрал её прямо.
    //
    // В тестах роутера может не быть — тогда просто остаёмся на форме.
    await router?.push({ name: 'trip', params: { id: trip.id } })
  } catch (error) {
    // Текст ошибки даёт бэкенд: он один знает правила окончательно,
    // и переписывать их здесь своими словами — значит разойтись с ним.
    submitError.value = error instanceof ApiError ? error.message : 'Не удалось создать поход'
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4">
    <p
      v-if="routeLoading"
      class="text-sm text-muted"
      data-test="create-trip-route-loading"
    >
      Загружаем маршрут…
    </p>

    <p
      v-else-if="routeProblem"
      class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
      data-test="create-trip-route-error"
    >
      {{ routeProblem }}
    </p>

    <div
      v-if="routeName && !routeLoading"
      class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
      data-test="create-trip-route-context"
    >
      <span class="min-w-0 break-words text-text">
        Маршрут-основа:
        <a
          :href="`/routes/${loadedRouteId}`"
          class="font-medium text-primary underline decoration-primary/40 underline-offset-2"
          data-test="create-trip-route-link"
        >
          {{ routeName }}
        </a>
      </span>
      <a
        v-if="routeMapUrl"
        :href="routeMapUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="text-primary underline decoration-primary/40 underline-offset-2"
        data-test="create-trip-route-map"
      >
        Карта треков на nakarte
      </a>
    </div>

    <TripForm
      v-if="!routeLoading"
      :key="loadedRouteId ?? 'plain'"
      submit-label="Создать поход"
      :is-submitting="isSubmitting"
      :error="submitError"
      :prefill="prefill"
      :source-route="sourceRoute"
      @submit="submit"
    />
  </div>
</template>

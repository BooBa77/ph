<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

import { ApiError } from '@/api/errors'
import {
  cancelRouteVisited,
  getRouteVisits,
  markRouteVisited,
} from '@/api/routes'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import type { RouteVisitsDto, RouteVisitorDto } from '@/types/routes'
import { routeVisitorsLabel, routeVisitsLabel } from '@/utils/routes'

/**
 * Прохождения маршрута (21.12.2026).
 *
 * «Я ходил этот маршрут» — одна ручная отметка на пару «маршрут + человек»;
 * кнопка видна, только пока у смотрящего нет ни проектного прохождения, ни
 * своей отметки (`canMarkVisited` приходит с сервера). Проектные походы не
 * снимаются: они считаются по завершённым походам, а не по этой кнопке.
 */
const props = defineProps<{ routeId: string; refreshToken?: number }>()

const emit = defineEmits<{ (event: 'changed'): void }>()

const data = ref<RouteVisitsDto | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)
const actionError = ref<string | null>(null)
const isSaving = ref(false)
const cancellingId = ref<string | null>(null)

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    data.value = await getRouteVisits(props.routeId)
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось загрузить прохождения. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }
}

async function markVisited(): Promise<void> {
  if (isSaving.value) return

  isSaving.value = true
  actionError.value = null

  try {
    await markRouteVisited(props.routeId)
    await load()
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить отметку. Попробуй ещё раз.'
    // 409 значит, что человек уже прошёл маршрут походом: сервер снял
    // ручную строку, поэтому список и кнопку нужно перечитать.
    if (problem instanceof ApiError && problem.status === 409) await load()
  } finally {
    isSaving.value = false
  }
}

async function cancelManual(visitor?: RouteVisitorDto): Promise<void> {
  if (isSaving.value) return
  if (visitor !== undefined && !visitor.canCancel) return

  isSaving.value = true
  actionError.value = null
  if (visitor !== undefined) cancellingId.value = visitor.id

  try {
    await cancelRouteVisited(props.routeId)
    await load()
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось снять отметку. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
    cancellingId.value = null
  }
}

onMounted(() => {
  void load()
})

watch(
  () => props.routeId,
  () => {
    data.value = null
    actionError.value = null
    void load()
  },
)

watch(
  () => props.refreshToken,
  () => {
    void load()
  },
)
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
    data-test="route-visits"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-base font-semibold text-text">Прохождения</h3>
      <p v-if="data" class="text-xs text-muted" data-test="route-visits-totals">
        {{ routeVisitorsLabel(data.visitorsTotal) }} ·
        {{ routeVisitsLabel(data.visitsTotal) }}
      </p>
    </div>

    <p v-if="isLoading && data === null" class="text-sm text-muted" data-test="route-visits-loading">
      Загружаем прохождения…
    </p>
    <p v-else-if="error" class="text-sm text-red-600" data-test="route-visits-error">
      {{ error }}
    </p>

    <template v-else-if="data">
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="data.canMarkVisited"
          type="button"
          class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isSaving"
          data-test="route-visit-mark"
          @click="markVisited"
        >
          {{ isSaving ? 'Сохраняем…' : 'Я ходил этот маршрут' }}
        </button>

        <button
          v-else-if="data.viewerManual"
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-surface px-4 py-2 text-sm text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isSaving"
          data-test="route-visit-cancel"
          @click="cancelManual()"
        >
          {{ isSaving ? 'Снимаем…' : 'Снять мою отметку' }}
        </button>

        <p
          v-else-if="data.viewerVisited"
          class="text-sm text-muted"
          data-test="route-visit-project"
        >
          Вы уже прошли этот маршрут в походе.
        </p>
      </div>

      <p v-if="actionError" class="text-sm text-red-600" data-test="route-visits-action-error">
        {{ actionError }}
      </p>

      <p v-if="data.items.length === 0" class="text-sm text-muted" data-test="route-visits-empty">
        Пока никто не прошёл этот маршрут.
      </p>

      <ul v-else class="flex flex-col gap-2" data-test="route-visits-list">
        <li
          v-for="visitor in data.items"
          :key="visitor.id"
          class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-field/40 px-3 py-2"
          data-test="route-visitor"
        >
          <div class="flex min-w-0 items-center gap-2">
            <UserAvatar
              :src="visitor.avatarUrl"
              :alt="visitor.displayName"
              :size="28"
            />
            <div class="flex min-w-0 flex-col">
              <span class="min-w-0 break-words text-sm text-text" data-test="route-visitor-name">
                {{ visitor.displayName }}
              </span>
              <span class="text-[11px] text-muted" data-test="route-visitor-source">
                {{ visitor.source === 'project' ? 'поход' : 'отметил сам' }}
                <template v-if="visitor.visitsCount > 1">
                  · {{ routeVisitsLabel(visitor.visitsCount) }}
                </template>
              </span>
            </div>
          </div>

          <button
            v-if="visitor.canCancel"
            type="button"
            class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600 disabled:opacity-50"
            :disabled="isSaving"
            data-test="route-visitor-cancel"
            @click="cancelManual(visitor)"
          >
            {{
              cancellingId === visitor.id && isSaving
                ? 'Снимаем…'
                : 'Снять'
            }}
          </button>
        </li>
      </ul>
    </template>
  </section>
</template>

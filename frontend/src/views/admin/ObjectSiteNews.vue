<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { ApiError } from '@/api/errors'
import {
  acknowledgeObjectSiteNews,
  listObjectSiteNews,
  type ObjectSiteNewsItem,
} from '@/api/objects'
import { useAuthStore } from '@/stores/auth'

/**
 * «Новые объекты сайта» — сообщение в админку (04.12.2026).
 *
 * Заказчик: cron проверяет `nature.baikal.ru` и сообщает о новых объектах,
 * которых нет в нашем справочнике. Пишет строки скрипт
 * `backend/scripts/nature-watch.mjs`, а этот экран показывает их админу:
 * имя, тип, район и ссылка на страницу сайта. «Просмотрено» закрывает
 * все сразу — список читают глазами и решают, что заводить.
 *
 * Строки не удаляются: история «что появлялось на сайте» остаётся в базе,
 * а из списка уходит по `acknowledged_at`. Если объект заведут сидом,
 * cron закроет сообщение сам.
 */
const auth = useAuthStore()

const isAdmin = computed(() => auth.user?.isAdmin === true)

const items = ref<ObjectSiteNewsItem[]>([])
const total = ref(0)
const isLoading = ref(false)
const isClosing = ref(false)
const error = ref<string | null>(null)

async function load(): Promise<void> {
  if (!isAdmin.value) return

  isLoading.value = true
  error.value = null

  try {
    const found = await listObjectSiteNews()
    items.value = found.items
    total.value = found.total
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось загрузить список'
  } finally {
    isLoading.value = false
  }
}

async function closeAll(): Promise<void> {
  if (isClosing.value || items.value.length === 0) return

  isClosing.value = true
  error.value = null

  try {
    await acknowledgeObjectSiteNews()
    items.value = []
    total.value = 0
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось закрыть сообщения'
  } finally {
    isClosing.value = false
  }
}

/** Дата находки словами: «4 декабря 2026 г.». */
function seenText(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <main>
    <h1 class="text-2xl font-bold text-text">Новые объекты сайта</h1>

    <template v-if="isAdmin">
      <p class="mt-2 max-w-2xl text-sm text-muted">
        «Природа Байкала» пополнилась объектами, которых нет в нашем справочнике.
        Список собирает cron-скрипт; заведи нужные сидом и отметь просмотренными.
      </p>

      <p v-if="isLoading" class="mt-4 text-sm text-muted" data-test="site-news-loading">
        Загружаем…
      </p>

      <p v-else-if="error" class="mt-4 text-sm text-red-600" data-test="site-news-error">
        {{ error }}
      </p>

      <template v-else>
        <p v-if="items.length === 0" class="mt-4 text-sm text-muted" data-test="site-news-empty">
          Новых объектов нет — справочник совпадает с сайтом.
        </p>

        <template v-else>
          <div class="mt-4 flex flex-wrap items-center gap-3">
            <p class="text-sm text-muted" data-test="site-news-total">
              Ждёт просмотра: {{ total }}
            </p>

            <p
              v-if="items.length < total"
              class="text-sm text-muted"
              data-test="site-news-partial"
            >
              Показаны первые {{ items.length }} из {{ total }}
            </p>

            <button
              type="button"
              class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
              :disabled="isClosing"
              data-test="site-news-close"
              @click="closeAll"
            >
              {{ isClosing ? 'Закрываем…' : 'Отметить просмотренными' }}
            </button>
          </div>

          <ul class="mt-4 max-w-3xl space-y-2" data-test="site-news-list">
            <li
              v-for="item in items"
              :key="item.id"
              class="rounded-xl border border-border bg-surface p-3"
              data-test="site-news-item"
            >
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <p class="text-base font-medium text-text">{{ item.name }}</p>
                <p class="text-xs text-muted">{{ item.type }} · {{ item.region }}</p>
              </div>

              <p class="mt-1 text-xs text-muted">Впервые замечен: {{ seenText(item.firstSeenAt) }}</p>

              <a
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer"
                class="mt-1 inline-block text-sm text-primary underline decoration-primary/40 underline-offset-2"
                data-test="site-news-link"
              >
                Открыть на nature.baikal.ru
              </a>
            </li>
          </ul>
        </template>
      </template>
    </template>

    <p v-else class="mt-3 text-sm text-red-600" data-test="site-news-forbidden">
      Раздел только для администратора.
    </p>
  </main>
</template>

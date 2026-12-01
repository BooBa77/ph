// frontend/src/stores/viewedPerson.ts

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { PublicUser } from '@/api/users'

/**
 * Человек, чей профиль сейчас открыт.
 *
 * Нужен общему каркасу: на `/people/:id` сайдбар и мобильное меню показывают
 * не мои разделы, а публичные разделы этого человека. Данные уже грузит
 * страница профиля (`PersonProfile`), и второй запрос из сайдбара был бы
 * лишним; стор — общая точка, куда страница кладёт ответ, а каркас читает.
 *
 * **Режим определяется маршрутом, а не наличием человека.** Пока профиль
 * грузится, сайдбар уже в чужом режиме и не мигает моим списком: иначе при
 * медленной сети человек успел бы увидеть свои «Чек-листы» на странице
 * Анны. Поэтому `person === null` — нормальное состояние загрузки,
 * а не сигнал «свой профиль».
 */
export const useViewedPersonStore = defineStore('viewedPerson', () => {
  const person = ref<PublicUser | null>(null)

  const displayName = computed(() => person.value?.displayName ?? '')
  const avatarUrl = computed(() => person.value?.avatarUrl ?? null)
  const isSelf = computed(() => person.value?.isSelf === true)

  /** Страница профиля загрузила человека (или сбросила при ошибке/уходе). */
  function setPerson(next: PublicUser | null) {
    person.value = next
  }

  return { person, displayName, avatarUrl, isSelf, setPerson }
})

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

import {
  SPORT_ACHIEVEMENTS_LIMIT,
  SPORT_ACHIEVEMENT_LABEL,
  SPORT_ACHIEVEMENT_MAX_LENGTH,
} from '@/types/sportExperience'

/**
 * Список особых достижений: произвольное число текстовых полей.
 *
 * Заказчик: в обеих секциях вкладки «Достижения» можно добавить любое
 * количество строк вроде «Чемпион мира» или «Золотой ледоруб» — это то,
 * чего нет в разрядных требованиях и что не влезает в словарь. Поэтому
 * здесь не `EditableField` (он про одно значение), а свой маленький
 * редактор: строки, крестик у каждой и кнопка «+ Своё» (03.12.2026 —
 * заказчик попросил короткую подпись вместо «+ Добавить достижение»).
 *
 * **Сохранение — списком целиком.** Бэкенд принимает массив и заменяет
 * прежний: добавили строку, убрали строку, поправили текст — одна отправка
 * на действие, как у выпадающих списков. Enter и потеря фокуса сохраняют,
 * как у остальных текстовых полей профиля.
 *
 * **Пустые строки не уходят.** Человек нажал «Добавить» и не заполнил —
 * это не достижение; пустые значения отфильтровываются перед отправкой.
 */
const props = withDefaults(
  defineProps<{
    /** К какой секции относится список: только для `data-test`. */
    section: 'alpinism' | 'tourism'
    /** Подпись слева. Одна и та же у каждой строки. */
    label?: string
    /** Подсказка в поле: у секций свои примеры. */
    placeholder?: string
    /** Сохранённые достижения (приходят из профиля). */
    achievements: string[]
  }>(),
  {
    label: SPORT_ACHIEVEMENT_LABEL,
    placeholder: '',
  },
)

const emit = defineEmits<{
  /** Новый список целиком: пустые строки уже выброшены. */
  save: [values: string[]]
}>()

/**
 * Черновик списка.
 *
 * Ввод идёт в него, а не в проп: отправка асинхронная, и до ответа сервера
 * поле не должно дёргаться. Когда ответ приходит, `watch` подставляет
 * сохранённый список — уже обрезанный и без пустых строк.
 */
const draft = ref<string[]>([])

/** Корень — чтобы найти только что добавленное поле и поставить фокус. */
const root = ref<HTMLElement | null>(null)

watch(
  () => props.achievements,
  (next) => {
    // Не переписываем черновик, если он уже совпадает: иначе каждый PATCH
    // из соседнего поля сбрасывал бы курсор в только что добавленной строке.
    const same =
      next.length === draft.value.length &&
      next.every((value, index) => value === draft.value[index])
    if (!same) draft.value = [...next]
  },
  { immediate: true },
)

/** Добавить пустую строку и сразу поставить в неё курсор. */
async function add() {
  if (draft.value.length >= SPORT_ACHIEVEMENTS_LIMIT) return

  draft.value.push('')
  await nextTick()

  const inputs = root.value?.querySelectorAll<HTMLInputElement>('input[data-achievement]')
  inputs?.[inputs.length - 1]?.focus()
}

/** Убрать строку и сохранить список без неё. */
function remove(index: number) {
  draft.value.splice(index, 1)
  commit()
}

/** Обновить строку черновика из поля ввода. */
function setValue(index: number, event: Event) {
  draft.value[index] = (event.target as HTMLInputElement).value
}

/**
 * Отправить список, если он изменился.
 *
 * Сравнение с пропом обязательно: `blur` приходит и тогда, когда человек
 * ничего не менял (кликнул мимо), а лишний PATCH на каждое касание профиля
 * не нужен.
 */
function commit() {
  const values = draft.value.map((value) => value.trim()).filter((value) => value !== '')
  const current = props.achievements
  const same =
    values.length === current.length && values.every((value, index) => value === current[index])

  if (!same) emit('save', values)
}
</script>

<template>
  <div ref="root" :data-test="`achievements-${section}`">
    <div
      v-for="(value, index) in draft"
      :key="index"
      class="flex flex-col gap-1 py-3 md:flex-row md:items-start md:gap-6"
    >
      <div class="text-sm text-muted md:w-48 md:shrink-0 md:pt-2">
        {{ label }}
      </div>

      <div class="flex min-w-0 flex-1 items-start gap-2">
        <input
          data-achievement
          type="text"
          :value="value"
          :placeholder="placeholder"
          :maxlength="SPORT_ACHIEVEMENT_MAX_LENGTH"
          :aria-label="label"
          class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
          @input="setValue(index, $event)"
          @keydown.enter.prevent="commit"
          @blur="commit"
        />

        <button
          type="button"
          class="shrink-0 cursor-pointer rounded-xl border border-border px-2.5 py-2 text-base leading-5 text-muted transition-colors hover:border-primary hover:text-text"
          :aria-label="`Удалить достижение «${value || 'без названия'}»`"
          :title="`Удалить достижение «${value || 'без названия'}»`"
          data-test="achievement-remove"
          @click="remove(index)"
        >
          ×
        </button>
      </div>
    </div>

    <div class="flex flex-col gap-1 py-1 md:flex-row md:gap-6">
      <div class="hidden md:block md:w-48 md:shrink-0" />

      <button
        type="button"
        class="cursor-pointer self-start rounded-xl border border-dashed border-border px-3 py-2 text-sm text-muted transition-colors hover:border-primary hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="draft.length >= SPORT_ACHIEVEMENTS_LIMIT"
        :title="
          draft.length >= SPORT_ACHIEVEMENTS_LIMIT
            ? `Не больше ${SPORT_ACHIEVEMENTS_LIMIT} достижений`
            : undefined
        "
        data-test="achievement-add"
        @click="add"
      >
        + Своё
      </button>
    </div>
  </div>
</template>

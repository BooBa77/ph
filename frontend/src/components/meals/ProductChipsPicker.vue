<script setup lang="ts">
import { ref } from 'vue'

import ProductPicker from '@/components/ui/ProductPicker.vue'
import type { Product } from '@/types/meals'

/**
 * Продукты фильтра: поиск по справочнику и выбранные чипы.
 *
 * Нужен дважды — для «Содержат продукты» и «Не содержат продукты».
 * Отдельный компонент, а не два поля в экране: добавление чипа, удаление
 * и защита от дубля должны вести себя одинаково.
 *
 * Поле поиска очищается после выбора: следующая строка фильтра — это новый
 * продукт, а не правка названия предыдущего.
 */
const props = withDefaults(
  defineProps<{
    label: string
    /** Подсказка в поле поиска. */
    placeholder?: string
    modelValue: readonly Product[]
  }>(),
  { placeholder: 'Название продукта' },
)

const emit = defineEmits<{
  'update:modelValue': [products: Product[]]
}>()

/** Текст в поле: ProductPicker умеет получать его от родителя. */
const query = ref('')

function remove(product: Product): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((row) => row.id !== product.id),
  )
}

function choose(product: Product): void {
  if (!props.modelValue.some((row) => row.id === product.id)) {
    emit('update:modelValue', [...props.modelValue, product])
  }

  query.value = ''
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1">
    <span class="text-xs text-muted">{{ label }}</span>

    <ProductPicker
      :query="query"
      :placeholder="placeholder"
      @update:query="query = $event"
      @select="choose"
    />

    <ul v-if="modelValue.length > 0" class="flex flex-wrap gap-1" data-test="product-chips">
      <li
        v-for="product in modelValue"
        :key="product.id"
        class="flex items-center gap-1 rounded-full border border-border bg-base px-2 py-0.5 text-xs text-text"
        data-test="product-chip"
      >
        <span class="min-w-0 break-words">{{ product.name }}</span>
        <button
          type="button"
          class="cursor-pointer text-muted transition-colors hover:text-text"
          :aria-label="`Убрать продукт «${product.name}»`"
          data-test="product-chip-remove"
          @click="remove(product)"
        >
          ✕
        </button>
      </li>
    </ul>
  </div>
</template>

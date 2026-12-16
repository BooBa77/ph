<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

/**
 * Фото в полный размер (06.12.2026).
 *
 * Заказчик: «клик по фото открывает его модалкой в полный размер».
 * Один компонент на сетку Дневника и обложку Альманаха: экран не должен
 * знать, откуда пришла картинка, — он получает `src` и закрывается.
 *
 * Устройство намеренно простое:
 *
 * - **затемнение и `object-contain`**: фото не растягивается и не режется,
 *   целиком влезает и в 1440, и в 390;
 * - **три способа закрыть**: Escape, клик по фону и крестик. На телефоне
 *   нет Escape, на десктопе — привычки тыкать в фон, поэтому нужны все три;
 * - **`aria-modal` и роль `dialog`**: экранные дикторы не читают страницу
 *   за модалкой, пока она открыта;
 * - **`overflow-hidden` на оверлее** и `max-w-full` у картинки: на 390
 *   горизонтального выезда нет даже у широкого снимка.
 */
const props = withDefaults(
  defineProps<{
    src: string
    alt?: string
  }>(),
  { alt: 'Изображение' },
)

const emit = defineEmits<{ close: [] }>()

function close(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') close()
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div
    class="fixed inset-0 z-[4000] flex items-center justify-center overflow-hidden bg-black/85 p-4"
    role="dialog"
    aria-modal="true"
    :aria-label="props.alt"
    data-test="photo-lightbox"
    @click.self="close"
  >
    <button
      type="button"
      class="absolute right-3 top-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/60 text-2xl leading-none text-white transition-colors hover:bg-black/80"
      aria-label="Закрыть"
      title="Закрыть"
      data-test="photo-lightbox-close"
      @click="close"
    >
      ×
    </button>

    <img
      :src="props.src"
      :alt="props.alt"
      class="max-h-full max-w-full object-contain"
      data-test="photo-lightbox-image"
      @click.stop
    />
  </div>
</template>

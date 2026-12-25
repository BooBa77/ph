<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * Фото в полноэкранной модалке (06.12.2026; увеличение — 25.12.2026).
 *
 * Заказчик: «клик по фото открывает его модалкой в полный размер», а с
 * 25.12.2026 — «в полноэкранной модалке с возможностью увеличения, не в
 * размер картинки». Один компонент на все модалки с фото: экран не должен
 * знать, откуда пришла картинка, — он получает `src` и закрывается.
 *
 * Устройство:
 *
 * - **затемнение и `object-contain`**: фото не растягивается и не режется,
 *   целиком влезает и в 1440, и в 390;
 * - **увеличение** кнопками «−»/«+» (и двойным кликом по снимку): масштаб
 *   от 1× до 4×, в увеличенном виде снимок можно таскать мышью/пальцем;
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

const MIN_SCALE = 1
const MAX_SCALE = 4
const ZOOM_STEP = 0.5

const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const dragging = ref(false)
let dragStartX = 0
let dragStartY = 0
let dragBaseX = 0
let dragBaseY = 0

const zoomed = computed(() => scale.value > MIN_SCALE)
const scaleLabel = computed(() => `${Math.round(scale.value * 100)}%`)
const imageStyle = computed(() => ({
  transform: `translate(${offsetX.value}px, ${offsetY.value}px) scale(${scale.value})`,
}))

function clampOffset(): void {
  if (scale.value <= MIN_SCALE) {
    offsetX.value = 0
    offsetY.value = 0
  }
}

function setScale(next: number): void {
  scale.value = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next))
  clampOffset()
}

function zoomIn(): void {
  setScale(scale.value + ZOOM_STEP)
}

function zoomOut(): void {
  setScale(scale.value - ZOOM_STEP)
}

function resetZoom(): void {
  scale.value = 1
  offsetX.value = 0
  offsetY.value = 0
}

function toggleZoom(): void {
  if (zoomed.value) resetZoom()
  else setScale(2.5)
}

function close(): void {
  resetZoom()
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') close()
  if (event.key === '+' || event.key === '=') zoomIn()
  if (event.key === '-') zoomOut()
  if (event.key === '0') resetZoom()
}

function onWheel(event: WheelEvent): void {
  // Колесо над снимком не прокручивает страницу под модалкой.
  event.preventDefault()
  if (event.deltaY < 0) zoomIn()
  else zoomOut()
}

function onPointerDown(event: PointerEvent): void {
  if (!zoomed.value) return
  dragging.value = true
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragBaseX = offsetX.value
  dragBaseY = offsetY.value
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value) return
  offsetX.value = dragBaseX + (event.clientX - dragStartX)
  offsetY.value = dragBaseY + (event.clientY - dragStartY)
}

function onPointerUp(): void {
  dragging.value = false
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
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
    @wheel.self.prevent="onWheel"
  >
    <button
      type="button"
      class="absolute right-3 top-3 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/60 text-2xl leading-none text-white transition-colors hover:bg-black/80"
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
      class="max-h-full max-w-full select-none object-contain"
      :class="zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'"
      :style="imageStyle"
      draggable="false"
      data-test="photo-lightbox-image"
      :data-scale="scale"
      :data-zoomed="String(zoomed)"
      @click.stop
      @dblclick.stop="toggleZoom"
      @pointerdown="onPointerDown"
      @wheel.stop.prevent="onWheel"
    />

    <div
      class="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-white shadow-lg"
      data-test="photo-lightbox-controls"
    >
      <button
        type="button"
        class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-xl leading-none transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        aria-label="Уменьшить"
        title="Уменьшить"
        :disabled="scale <= MIN_SCALE"
        data-test="photo-lightbox-zoom-out"
        @click="zoomOut"
      >
        −
      </button>
      <button
        type="button"
        class="min-w-14 cursor-pointer rounded-full px-2 py-1 text-xs font-medium tabular-nums transition-colors hover:bg-white/20"
        aria-label="Сбросить масштаб"
        title="Сбросить масштаб"
        data-test="photo-lightbox-zoom-reset"
        @click="resetZoom"
      >
        {{ scaleLabel }}
      </button>
      <button
        type="button"
        class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-xl leading-none transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        aria-label="Увеличить"
        title="Увеличить"
        :disabled="scale >= MAX_SCALE"
        data-test="photo-lightbox-zoom-in"
        @click="zoomIn"
      >
        +
      </button>
    </div>
  </div>
</template>

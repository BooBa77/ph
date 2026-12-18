<script setup lang="ts">
import { computed } from 'vue'

/**
 * Экспорт видимой области «Троп» (17.12.2026; KMZ с 18.12.2026).
 *
 * Один блок на обычный и полноэкранный режим: заголовок «Скачать файлы»,
 * чекбокс «выгружать с фото», GPX или KMZ (настоящий архив) одним файлом
 * и послойный ZIP. В интерфейсе пишем KMZ; KML молча понимается при
 * импорте. Сборку файлов делает сервер, чтобы карта и экспорт не разошлись.
 */
const props = defineProps<{
  withPhotos: boolean
  exporting: boolean
  tooMany: boolean
}>()

const emit = defineEmits<{
  (event: 'update:withPhotos', value: boolean): void
  (event: 'export-single'): void
  (event: 'export-layered'): void
}>()

const photosModel = computed({
  get: () => props.withPhotos,
  set: (value: boolean) => emit('update:withPhotos', value),
})

const singleLabel = computed(() =>
  props.withPhotos
    ? 'Скачать KMZ одним файлом'
    : 'Скачать GPX одним файлом',
)
const layeredLabel = computed(() =>
  props.withPhotos ? 'Скачать KMZ послойно' : 'Скачать GPX послойно',
)
</script>

<template>
  <section
    class="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3"
    data-test="geo-export-block"
  >
    <h2 class="text-base font-semibold text-text">Скачать файлы</h2>
    <span class="text-xs text-muted">
      Итог работы: экспорт видимой области с учётом фильтров.
    </span>
    <label class="inline-flex items-center gap-2 text-sm text-text">
      <input
        v-model="photosModel"
        type="checkbox"
        class="accent-primary"
        data-test="geo-export-photos"
      />
      выгружать с фото (KMZ; фото точечных объектов)
    </label>
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        data-test="geo-export"
        :disabled="exporting || tooMany"
        @click="emit('export-single')"
      >
        {{ exporting ? 'Готовлю файл…' : singleLabel }}
      </button>
      <button
        type="button"
        class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
        data-test="geo-export-layered"
        :disabled="exporting || tooMany"
        @click="emit('export-layered')"
      >
        {{ layeredLabel }}
      </button>
    </div>
  </section>
</template>

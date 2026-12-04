<script setup lang="ts">
import { computed, ref } from 'vue'

import { ApiError } from '@/api/errors'
import {
  applyObjectsImport,
  exportObjectsXlsx,
  previewObjectsImport,
  type ObjectsImportItem,
  type ObjectsImportPreview,
  type ObjectsImportReport,
} from '@/api/objects'
import { useAuthStore } from '@/stores/auth'

/**
 * «Объекты: обмен XLSX» (04.12.2026).
 *
 * Заказчик: справочник — больше четырёх тысяч объектов, и править их
 * по одному в вебе неудобно; проще выгрузить книгу, поправить в Excel
 * и загрузить обратно. Поэтому экран не редактор, а обмен:
 *
 *  - «Скачать книгу» — сводная: база и снимок nature.baikal.ru рядом,
 *    с готовым действием, колонками «Название в БД» / «Название
 *    на nature.baikal.ru» и листом «Справка»;
 *  - выбрать файл → «Проверить» — сервер считает план и показывает
 *    только то, что изменится, и строки с ошибками;
 *  - «Применить» — запись одной транзакцией.
 *
 * Пока не нажато «Применить», в базе ничего не меняется. Строки
 * с ошибками при применении пропускаются — это написано рядом с кнопкой,
 * чтобы «применилось не всё» не стало сюрпризом.
 */
const auth = useAuthStore()
const isAdmin = computed(() => auth.user?.isAdmin === true)

const file = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const preview = ref<ObjectsImportPreview | null>(null)
const report = ref<ObjectsImportReport | null>(null)

const isDownloading = ref(false)
const isPreviewing = ref(false)
const isApplying = ref(false)
const error = ref<string | null>(null)

/** Сколько строк таблицы рисуем: остальное — в итогах. */
const VISIBLE_LIMIT = 300

const STATUS_LABELS: Record<string, string> = {
  create: 'Создать',
  update: 'Обновить',
  unchanged: 'Без изменений',
  skip: 'Пропустить',
  error: 'Ошибка',
}

const STATUS_CLASSES: Record<string, string> = {
  create: 'bg-emerald-50 text-emerald-700',
  update: 'bg-amber-50 text-amber-700',
  error: 'bg-red-50 text-red-700',
}

const visibleItems = computed<ObjectsImportItem[]>(
  () => preview.value?.items.slice(0, VISIBLE_LIMIT) ?? [],
)

const toApply = computed(
  () => (preview.value?.totals.create ?? 0) + (preview.value?.totals.update ?? 0),
)

function onFile(event: Event): void {
  const input = event.target as HTMLInputElement
  file.value = input.files?.[0] ?? null
  preview.value = null
  report.value = null
  error.value = null
}

function resetFile(): void {
  file.value = null
  if (fileInput.value) fileInput.value.value = ''
}

function problemText(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

async function download(): Promise<void> {
  if (isDownloading.value) return

  isDownloading.value = true
  error.value = null

  try {
    const blob = await exportObjectsXlsx()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `objects-${new Date().toISOString().slice(0, 10)}.xlsx`
    link.click()
    URL.revokeObjectURL(url)
  } catch (problem) {
    error.value = problemText(problem, 'Не удалось скачать книгу')
  } finally {
    isDownloading.value = false
  }
}

async function check(): Promise<void> {
  if (!file.value || isPreviewing.value) return

  isPreviewing.value = true
  error.value = null
  report.value = null

  try {
    preview.value = await previewObjectsImport(file.value)
  } catch (problem) {
    error.value = problemText(problem, 'Не удалось проверить файл')
    preview.value = null
  } finally {
    isPreviewing.value = false
  }
}

async function apply(): Promise<void> {
  if (!file.value || isApplying.value || toApply.value === 0) return

  isApplying.value = true
  error.value = null

  try {
    report.value = await applyObjectsImport(file.value)
    preview.value = null
    resetFile()
  } catch (problem) {
    error.value = problemText(problem, 'Не удалось применить книгу')
  } finally {
    isApplying.value = false
  }
}

/** «Широта: 51.7 → 51.719281; Источник: scheme → exact». */
function changesText(item: ObjectsImportItem): string {
  return item.changes
    .map((change) => `${change.field}: ${change.from ?? '—'} → ${change.to ?? '—'}`)
    .join('; ')
}

function statusLabel(item: ObjectsImportItem): string {
  return STATUS_LABELS[item.status] ?? item.status
}
</script>

<template>
  <main>
    <h1 class="text-2xl font-bold text-text">Объекты: обмен XLSX</h1>

    <template v-if="isAdmin">
      <p class="mt-2 max-w-2xl text-sm text-muted">
        Справочник правится книгой: скачайте её, измените нужные строки в Excel и загрузите
        обратно. В книге — база и снимок nature.baikal.ru: колонки «Название в БД»
        и «Название на nature.baikal.ru», действие уже расставлено. Если снимка сайта
        на сервере нет, книга соберётся только из базы. Сначала «Проверить» — сервер
        покажет, что создастся и что изменится; до «Применить» база не меняется. Полные
        правила заполнения — на листе «Справка» в скачанной книге, короткая версия — ниже.
      </p>

      <details class="mt-3 max-w-3xl rounded-xl border border-border bg-surface p-3 text-sm text-muted">
        <summary class="cursor-pointer text-text">Как заполнять таблицу</summary>
        <ul class="mt-2 list-disc space-y-1 pl-5">
          <li><b class="text-text">ID</b> — id объекта в базе. Пустой ID означает новый объект.</li>
          <li><b class="text-text">Название</b> и <b class="text-text">Тип</b> обязательны: до 200 и до 50 символов.</li>
          <li>
            <b class="text-text">Родитель (ID)</b> — только id, пусто — без родителя. Список родителей:
            на листе «Объекты» отфильтруйте колонку «Тип» по «район» и возьмите нужный ID.
          </li>
          <li>
            <b class="text-text">Широта</b> и <b class="text-text">Долгота</b> — WGS 84, заполняются только
            вместе; запятая как разделитель допустима. <b class="text-text">Источник</b> — <code>exact</code>
            (точная точка сайта) или <code>scheme</code> (по схеме района), без него пара не принимается.
          </li>
          <li>
            <b class="text-text">Действие</b> — «обновить», «создать» или «пропустить»; «пропустить» —
            строку не трогать, даже если в ней что-то изменено.
          </li>
          <li>Пустая ячейка у существующего объекта означает «очистить поле» — это видно в проверке.</li>
          <li>Импорт ничего не удаляет; <b class="text-text">Примечание</b> в базу не попадает.</li>
        </ul>
      </details>

      <div class="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
          :disabled="isDownloading"
          data-test="objects-export"
          @click="download"
        >
          {{ isDownloading ? 'Собираем книгу…' : 'Скачать книгу' }}
        </button>

        <label
          class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm text-text transition-colors hover:border-primary"
        >
          Выбрать файл
          <input
            ref="fileInput"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            class="hidden"
            data-test="objects-file"
            @change="onFile"
          />
        </label>

        <button
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          :disabled="!file || isPreviewing"
          data-test="objects-preview"
          @click="check"
        >
          {{ isPreviewing ? 'Проверяем…' : 'Проверить файл' }}
        </button>

        <p v-if="file" class="text-sm text-muted" data-test="objects-file-name">
          {{ file.name }}
        </p>
      </div>

      <p v-if="error" class="mt-4 text-sm text-red-600" data-test="objects-error">
        {{ error }}
      </p>

      <section v-if="preview" class="mt-6 max-w-5xl" data-test="objects-preview-result">
        <h2 class="text-lg font-semibold text-text">Что изменится</h2>

        <div class="mt-2 flex flex-wrap gap-3 text-sm" data-test="objects-totals">
          <span class="rounded-lg bg-surface px-2 py-1 text-muted">
            Строк: {{ preview.totals.rows }}
          </span>
          <span class="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-700">
            Создать: {{ preview.totals.create }}
          </span>
          <span class="rounded-lg bg-amber-50 px-2 py-1 text-amber-700">
            Обновить: {{ preview.totals.update }}
          </span>
          <span class="rounded-lg bg-surface px-2 py-1 text-muted">
            Без изменений: {{ preview.totals.unchanged }}
          </span>
          <span class="rounded-lg bg-surface px-2 py-1 text-muted">
            Пропущено: {{ preview.totals.skip }}
          </span>
          <span v-if="preview.totals.error > 0" class="rounded-lg bg-red-50 px-2 py-1 text-red-700">
            Ошибок: {{ preview.totals.error }}
          </span>
        </div>

        <p v-if="preview.totals.error > 0" class="mt-3 text-sm text-red-600">
          Строки с ошибками при применении будут пропущены — их можно исправить и загрузить
          книгу заново.
        </p>

        <div class="mt-3 max-h-96 overflow-auto rounded-xl border border-border" data-test="objects-items">
          <table class="w-full border-collapse text-left text-sm">
            <thead class="sticky top-0 bg-surface text-muted">
              <tr>
                <th class="px-3 py-2 font-medium">Строка</th>
                <th class="px-3 py-2 font-medium">Действие</th>
                <th class="px-3 py-2 font-medium">Название</th>
                <th class="px-3 py-2 font-medium">Изменения и ошибки</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in visibleItems"
                :key="item.rowNumber"
                class="border-t border-border align-top"
                data-test="objects-item"
              >
                <td class="px-3 py-2 text-muted">{{ item.rowNumber }}</td>
                <td class="px-3 py-2">
                  <span
                    class="rounded px-2 py-0.5 text-xs"
                    :class="STATUS_CLASSES[item.status] ?? 'bg-surface text-muted'"
                  >
                    {{ statusLabel(item) }}
                  </span>
                </td>
                <td class="px-3 py-2 text-text">{{ item.name || '—' }}</td>
                <td class="px-3 py-2 text-muted">
                  <p v-if="item.errors.length > 0" class="text-red-600">
                    {{ item.errors.join('; ') }}
                  </p>
                  <p v-else-if="item.changes.length > 0">{{ changesText(item) }}</p>
                  <p v-else>Новая строка</p>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p v-if="preview.items.length > VISIBLE_LIMIT" class="mt-2 text-sm text-muted">
          Показаны первые {{ VISIBLE_LIMIT }} из {{ preview.items.length }}.
        </p>

        <div class="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            class="cursor-pointer rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            :disabled="toApply === 0 || isApplying"
            data-test="objects-apply"
            @click="apply"
          >
            {{ isApplying ? 'Применяем…' : `Применить (${toApply})` }}
          </button>

          <p class="text-sm text-muted">
            Запишется объектов: {{ toApply }}<template v-if="preview.totals.error > 0">,
            строк с ошибками: {{ preview.totals.error }}</template>.
          </p>
        </div>
      </section>

      <section v-if="report" class="mt-6 max-w-2xl" data-test="objects-report">
        <h2 class="text-lg font-semibold text-text">Готово</h2>
        <p class="mt-2 text-sm text-text">
          Создано: {{ report.created }}, обновлено: {{ report.updated }}, без изменений:
          {{ report.unchanged }}, пропущено: {{ report.skipped }}, ошибок:
          {{ report.errors }}.
        </p>
      </section>
    </template>

    <p v-else class="mt-3 text-sm text-red-600" data-test="objects-forbidden">
      Раздел только для администратора.
    </p>
  </main>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

import type { PublicTraces } from '@/api/users'
import { useSectionOpen } from '@/composables/useSectionOpen'
import { traceText } from '@/utils/traces'

/**
 * «Следы» в «Достижениях» (05.12.2026).
 *
 * Заказчик: ниже «Моей активности» — сворачиваемая секция, в ней объекты,
 * которые человек прошёл походами (цель и маршрут) и отметил как посещённые.
 * Группировка — район, внутри район — тип; обе группы сворачиваются.
 * Строка — ссылка на карточку объекта и дата в скобках
 * («Мунку-Сардык (12.06.2026 - 15.06.2026)»).
 *
 * Один компонент на два места — свой и гостевой раздел, как список созданных
 * объектов: формат строки задан заказчиком дословно, и две вёрстки разошлись
 * бы на первой правке. Данные уже сгруппированы сервером: правило «объект
 * из закрытого похода не выдаёт место» живёт рядом с запросом.
 *
 * Над районами — ручные отметки маршрутов «Я ходил этот маршрут» (решение
 * 22.12.2026). Это не объекты: маршрут не раскрывается в свои объекты, а
 * его поход виден в «Активности»; сюда попадают только такие отметки.
 *
 * Верхняя секция помнит свёрнутость в общем ключе «Достижений» — так же,
 * как разряды. Группы района и типа живут до перезагрузки: их много,
 * и по умолчанию они свёрнуты, иначе экран открывался бы простынёй.
 */
const props = defineProps<{
  /** «Следы» человека, уже по районам и типам. */
  traces: PublicTraces
}>()

const { isOpen: isSectionOpen, onToggle: onSectionToggle } = useSectionOpen(
  'ph.achievements.sections.open',
)

/**
 * Старый ответ API без `routes` (или закешированный до выкатки) не должен
 * ронять «Следы»: маршрутный блок просто пуст.
 */
const traceRoutes = computed(() => props.traces.routes ?? [])

/** Свёрнутость вложенных групп: район и тип, по умолчанию закрыты. */
const openGroups = ref<Record<string, boolean>>({})

function isGroupOpen(key: string): boolean {
  return openGroups.value[key] === true
}

function onGroupToggle(key: string, event: Event): void {
  openGroups.value[key] = (event.target as HTMLDetailsElement).open
}

/** Ключи групп: id района и типа вместе, чтобы одинаковые типы не слились. */
function districtKey(id: string | null): string {
  return `district:${id ?? 'none'}`
}

function typeKey(districtId: string | null, type: string): string {
  return `type:${districtId ?? 'none'}:${type}`
}
</script>

<template>
  <details
    :open="isSectionOpen('traces')"
    class="mt-8 border-t border-border pt-6"
    data-test="person-traces"
    @toggle="onSectionToggle('traces', $event)"
  >
    <summary
      class="flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
    >
      <span class="shrink-0 text-xs text-muted" aria-hidden="true">
        {{ isSectionOpen('traces') ? '▾' : '▸' }}
      </span>
      <span>Следы</span>
    </summary>

    <p class="mt-1 text-sm text-muted">
      Места из завершённых походов и отметок «я здесь был». Нажми на район,
      чтобы раскрыть типы объектов.
    </p>

    <p
      v-if="props.traces.total === 0 && traceRoutes.length === 0"
      class="mt-2 text-sm text-muted"
      data-test="person-traces-empty"
    >
      Следов пока нет: для них нужен завершённый поход или отметка «я здесь был».
    </p>

    <div v-else class="mt-2 flex flex-col gap-2">
      <div
        v-if="traceRoutes.length > 0"
        class="rounded-xl border border-border bg-surface px-3 py-2"
        data-test="person-traces-routes"
      >
        <div class="text-sm font-medium text-text">Маршруты</div>
        <ul class="mt-1 flex flex-col gap-1 pl-4">
          <li v-for="route in traceRoutes" :key="route.id">
            <RouterLink
              :to="{ name: 'route-detail', params: { id: route.id } }"
              class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
              data-test="person-traces-route"
            >
              {{ route.name }}
            </RouterLink>
          </li>
        </ul>
      </div>

      <details
        v-for="district in props.traces.districts"
        :key="districtKey(district.id)"
        :open="isGroupOpen(districtKey(district.id))"
        class="rounded-xl border border-border bg-surface"
        data-test="person-traces-district"
        @toggle="onGroupToggle(districtKey(district.id), $event)"
      >
        <summary
          class="flex cursor-pointer select-none items-center gap-2 px-3 py-2 text-sm font-medium text-text"
        >
          <span class="shrink-0 text-xs text-muted" aria-hidden="true">
            {{ isGroupOpen(districtKey(district.id)) ? '▾' : '▸' }}
          </span>
          <span data-test="person-traces-district-name">{{ district.name }}</span>
          <span class="ml-auto text-xs text-muted" data-test="person-traces-district-total">
            {{ district.total }}
          </span>
        </summary>

        <div class="flex flex-col gap-2 border-t border-border px-3 py-2">
          <details
            v-for="type in district.types"
            :key="typeKey(district.id, type.type)"
            :open="isGroupOpen(typeKey(district.id, type.type))"
            data-test="person-traces-type"
            @toggle="onGroupToggle(typeKey(district.id, type.type), $event)"
          >
            <summary
              class="flex cursor-pointer select-none items-center gap-2 text-sm text-text"
            >
              <span class="shrink-0 text-xs text-muted" aria-hidden="true">
                {{ isGroupOpen(typeKey(district.id, type.type)) ? '▾' : '▸' }}
              </span>
              <span class="capitalize" data-test="person-traces-type-name">{{ type.type }}</span>
              <span class="ml-auto text-xs text-muted">{{ type.objects.length }}</span>
            </summary>

            <ul class="mt-1 flex flex-col gap-1 pl-4">
              <li v-for="object in type.objects" :key="object.id">
                <RouterLink
                  :to="{ path: '/objects', query: { object: object.id } }"
                  class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
                  data-test="person-traces-object"
                >
                  {{ traceText(object) }}
                </RouterLink>
              </li>
            </ul>
          </details>
        </div>
      </details>
    </div>
  </details>
</template>

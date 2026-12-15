<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import type { GeoBbox, GeoFeature } from '@/types/geo'

/**
 * Карта гео-объектов на Leaflet (15.12.2026).
 *
 * Подложки — OpenStreetMap и OpenTopoMap с обязательной атрибуцией;
 * переключатель слоёв стандартный. Данные приходят снаружи (компонент не
 * ходит в API): страница запрашивает их по bbox и передаёт сюда список
 * объектов. Pan/zoom перечитывает — компонент сообщает новый bbox событием.
 *
 * Точки рисуются цветными кружками по цвету типа, линии — полилиниями.
 * Клик по объекту отдаёт его наверх для карточки. Ни рисования, ни
 * редактирования здесь нет.
 */
const props = defineProps<{
  features: GeoFeature[]
  /** Трек, на который нужно перейти (ссылка из уведомления). */
  focus?: GeoFeature | null
}>()

const emit = defineEmits<{
  (event: 'bbox-change', bbox: GeoBbox): void
  (event: 'select', feature: GeoFeature): void
}>()

const container = ref<HTMLDivElement | null>(null)
/** Карта на весь экран (15.12.2026): кнопка на карте и Escape для выхода. */
const fullscreen = ref(false)
let previousBodyOverflow = ''

/** Карта и слой объектов — не реактивные значения, обычные переменные setup. */
let map: L.Map | null = null
let featureLayer: L.LayerGroup | null = null

/** Атрибуция обязательна при использовании чужих тайлов. */
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const OPENTOPOMAP_ATTRIBUTION =
  'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Map style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'

/** Экранировать текст для HTML-подсказки Leaflet (имена приходят с сервера). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function toggleFullscreen(): void {
  fullscreen.value = !fullscreen.value
  void nextTick(() => map?.invalidateSize())
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && fullscreen.value) toggleFullscreen()
}

function emitBbox(): void {
  if (!map) return
  const bounds = map.getBounds()
  emit('bbox-change', {
    minLon: bounds.getWest(),
    minLat: bounds.getSouth(),
    maxLon: bounds.getEast(),
    maxLat: bounds.getNorth(),
  })
}

/** Подвести карту к треку: к точке — ближе, к линии — по её границам. */
function focusOn(feature: GeoFeature | null | undefined): void {
  if (!map || !feature) return

  const points: [number, number][] = []

  if (feature.geometry.type === 'Point') {
    const [lon, lat] = feature.geometry.coordinates
    points.push([lat, lon])
  } else if (feature.geometry.type === 'LineString') {
    for (const [lon, lat] of feature.geometry.coordinates) points.push([lat, lon])
  } else {
    for (const segment of feature.geometry.coordinates) {
      for (const [lon, lat] of segment) points.push([lat, lon])
    }
  }

  if (points.length === 0) return
  if (points.length === 1) {
    map.setView(points[0]!, 13)
    return
  }

  map.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 14 })
}

function drawFeatures(): void {
  if (!map || !featureLayer) return

  featureLayer.clearLayers()

  for (const feature of props.features) {
    const color = feature.properties.type.color || '#2563eb'

    if (feature.geometry.type === 'Point') {
      const [lon, lat] = feature.geometry.coordinates
      const marker = L.circleMarker([lat, lon], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      })
      marker.bindTooltip(escapeHtml(feature.properties.name), {
        direction: 'top',
      })
      marker.on('click', () => emit('select', feature))
      marker.addTo(featureLayer)
      continue
    }

    const segments =
      feature.geometry.type === 'LineString'
        ? [feature.geometry.coordinates]
        : feature.geometry.coordinates

    for (const segment of segments) {
      const points: [number, number][] = segment.map(([lon, lat]) => [lat, lon])
      const line = L.polyline(points, {
        color,
        weight: 4,
        opacity: 0.85,
      })
      line.on('click', () => emit('select', feature))
      line.addTo(featureLayer)
    }
  }
}

onMounted(() => {
  if (!container.value) return

  // Центр и зум подобраны так, чтобы демо-объекты вокруг Байкала были
  // видны сразу и на широком экране, и на телефоне: при 390 px ширина
  // карты меньше, а зум 6 всё ещё покрывает западный берег и юг озера.
  map = L.map(container.value, {
    center: [52.9, 106.8],
    zoom: 6,
    zoomControl: true,
  })

  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: OSM_ATTRIBUTION,
  })
  const openTopoMap = L.tileLayer(
    'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 17,
      attribution: OPENTOPOMAP_ATTRIBUTION,
    },
  )

  osm.addTo(map)
  L.control
    .layers(
      { OpenStreetMap: osm, OpenTopoMap: openTopoMap },
      undefined,
      { position: 'topright' },
    )
    .addTo(map)

  featureLayer = L.layerGroup().addTo(map)

  map.on('moveend', emitBbox)
  drawFeatures()
  emitBbox()
  focusOn(props.focus)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = previousBodyOverflow
  map?.remove()
  map = null
  featureLayer = null
})

watch(fullscreen, (value) => {
  if (value) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow
  }
})

watch(
  () => props.features,
  () => drawFeatures(),
)

watch(
  () => props.focus,
  (feature) => focusOn(feature),
)
</script>

<template>
  <div
    :class="
      fullscreen
        ? 'fixed inset-0 z-[3000] h-screen w-screen overflow-hidden bg-surface'
        : 'relative h-[28rem] w-full overflow-hidden rounded-xl border border-border bg-surface'
    "
    data-test="geo-map"
    aria-label="Карта гео-объектов"
  >
    <div ref="container" class="h-full w-full" />
    <button
      type="button"
      class="absolute bottom-2 right-2 z-[1000] rounded-lg border border-border bg-surface/95 px-2.5 py-1.5 text-xs font-medium text-text shadow-sm transition-colors hover:bg-surface"
      :aria-label="
        fullscreen ? 'Свернуть карту' : 'Развернуть карту на весь экран'
      "
      :title="fullscreen ? 'Свернуть карту' : 'Развернуть на весь экран'"
      data-test="geo-fullscreen"
      @click.stop="toggleFullscreen"
    >
      {{ fullscreen ? 'Свернуть' : 'На весь экран' }}
    </button>
  </div>
</template>

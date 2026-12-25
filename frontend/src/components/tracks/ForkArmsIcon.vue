<script setup lang="ts">
/**
 * Символ формы развилки — 3/4/5/6 лучей (25.12.2026).
 *
 * Владелец попросил перерисовать иконки-символы лучей аккуратнее: ровные
 * лучи из одного центра, без растровых картинок. 3 — Y, 4 — X, 5 — звезда,
 * 6 — снежинка-звёздочка. Цвет наследуется от кнопки (`currentColor`).
 */
withDefaults(
  defineProps<{
    arms: 3 | 4 | 5 | 6
    size?: number
  }>(),
  { size: 22 },
)
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <template v-if="arms === 3">
      <path d="M12 12v8.5" />
      <path d="M12 12 5.5 5" />
      <path d="M12 12 18.5 5" />
    </template>
    <template v-else-if="arms === 4">
      <path d="M5.5 5.5 18.5 18.5" />
      <path d="M18.5 5.5 5.5 18.5" />
    </template>
    <template v-else-if="arms === 5">
      <path d="M12 12V3.5" />
      <path d="M12 12 3.9 9.4" />
      <path d="M12 12 7 18.9" />
      <path d="M12 12 17 18.9" />
      <path d="M12 12 20.1 9.4" />
    </template>
    <template v-else>
      <path d="M12 3.5v17" />
      <path d="M4.6 7.75 19.4 16.25" />
      <path d="M19.4 7.75 4.6 16.25" />
    </template>
  </svg>
</template>

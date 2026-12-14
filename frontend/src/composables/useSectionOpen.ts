import { ref } from 'vue'

/**
 * Свёрнутость секций, которую помнит браузер.
 *
 * Общий приём для «Достижений» (03.12.2026): заказчик просил, чтобы секции
 * «Альпинизм и скайраннинг» и «Спортивный туризм» сворачивались. Состояние
 * живёт в `localStorage` по ключу на весь раздел: в объекте записывается
 * только явно свёрнутое (`false`), поэтому новая секция по умолчанию
 * раскрыта, а не прячется от человека, который её ещё не видел.
 *
 * `localStorage` может быть недоступен (приватный режим, запрет хранилища):
 * тогда состояние живёт до перезагрузки, но экран не падает.
 */
export function useSectionOpen(storageKey: string) {
  const state = ref<Record<string, boolean>>(read())

  function read(): Record<string, boolean> {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (raw === null) return {}

      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}

      const result: Record<string, boolean> = {}
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'boolean') result[key] = value
      }

      return result
    } catch {
      // Мусор в хранилище — все секции открыты, а не спрятаны.
      return {}
    }
  }

  function write(next: Record<string, boolean>): void {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Хранилище недоступно — помним до перезагрузки. Секции живут.
    }
  }

  /** Секция открыта, пока человек явно её не свернул. */
  function isOpen(id: string): boolean {
    return state.value[id] !== false
  }

  /** `<details>` сам переключил состояние — запоминаем его. */
  function onToggle(id: string, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open
    if (isOpen(id) === open) return

    const next = { ...state.value, [id]: open }
    state.value = next
    write(next)
  }

  /**
   * Открыть/закрыть программно.
   *
   * Нужно, когда действие снаружи свёрнутого раздела обязано показать его
   * содержимое: «Добавить рецепт» у свёрнутой группы раскрывает группу,
   * иначе форма появляется в спрятанном теле, и клик выглядит как пустой.
   */
  function setOpen(id: string, open: boolean): void {
    if (isOpen(id) === open) return

    const next = { ...state.value, [id]: open }
    state.value = next
    write(next)
  }

  return { isOpen, onToggle, setOpen }
}

/**
 * Правило видимости похода для смотрящего (05.12.2026).
 *
 * Одно условие на все запросы, которые показывают чужие походы: лента,
 * публичные разделы профиля и «Следы». Копий было уже две — в
 * `ObjectsService` и `PublicSectionsService`; третья разошлась бы на первой
 * правке, и один экран показал бы закрытый поход, а другой нет.
 *
 * `$1` — id смотрящего, `alias` — алиас таблицы `trips` в запросе.
 * Подставляется строкой, потому что условие живёт внутри больших SQL:
 * параметры у TypeORM позиционные, и передать сюда `$1` значением нельзя.
 */
export function tripVisibleToViewerSql(alias = 't'): string {
  return `(${alias}.visibility = 'public'
    OR ${alias}.organizer_user_id = $1
    OR EXISTS (
      SELECT 1 FROM trip_participants viewer
       WHERE viewer.trip_id = ${alias}.id AND viewer.user_id = $1
    ))`;
}

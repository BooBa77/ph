/**
 * Высоты трека (22.12.2026).
 *
 * Решение заказчика: высоты берём только из источника — KML `coordinates`
 * (`lon,lat[,alt]`), GPX `<trkpt>…<ele>…</ele>`, KMZ через вложенный KML.
 * Ничего не выдумываем и не интерполируем: пропущенная высота — `null`,
 * высот нет вовсе — SQL `NULL` (а не `[[null]]`).
 *
 * Профиль — массив компонентов геометрии, каждый компонент — массив высот
 * по вершинам в том же порядке: Point — `[[z]]`, LineString — `[[z1,z2,…]]`,
 * MultiLineString — по массиву на линию. Топология и геометрия остаются
 * двумерными: `geom` и GeoJSON высот не получают.
 */

/** Высота вершины в метрах; `null` — высоты в источнике нет. */
export type TrackElevation = number | null;

/** Профиль высот: по массиву на каждый компонент геометрии. */
export type ElevationProfile = TrackElevation[][];

/**
 * Собрать профиль из высот компонентов геометрии.
 *
 * `null`, если высоты нет ни у одной вершины: в БД это SQL `NULL`.
 * Возвращать `[[null]]` нельзя — такой профиль выглядел бы как объект
 * с известной (нулевой) высотой.
 */
export function buildElevationProfile(
  components: ReadonlyArray<ReadonlyArray<TrackElevation>>,
): ElevationProfile | null {
  if (components.length === 0) return null;
  const hasHeight = components.some((component) =>
    component.some((height) => height !== null),
  );
  if (!hasHeight) return null;
  return components.map((component) => [...component]);
}

/** Разобрать высоту из текста `<ele>` или третьего поля координаты KML. */
export function parseTrackElevation(raw: string | undefined): TrackElevation {
  if (raw === undefined) return null;
  const text = raw.trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

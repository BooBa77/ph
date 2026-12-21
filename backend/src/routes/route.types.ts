/**
 * «Маршруты» (21.12.2026).
 *
 * Тип движения маршрута не заводит свой справочник: это те же шесть
 * кодов, что у походных треков (`TRACK_MOVEMENT_TYPES`), но у маршрута
 * их может быть несколько — они лежат строками в `route_movement_types`.
 * Поэтому здесь только собственные признаки маршрута: темп и сезон.
 */

/** Темп движения: «ниже среднего», «средний», «выше среднего». */
export const ROUTE_PACES = [
  'below_average',
  'average',
  'above_average',
] as const;

export type RoutePace = (typeof ROUTE_PACES)[number];

/** Подписи для интерфейса: новая строка без подписи — сразу видно. */
export const ROUTE_PACE_LABELS: Record<RoutePace, string> = {
  below_average: 'ниже среднего',
  average: 'средний',
  above_average: 'выше среднего',
};

/** Сезон прохождения: лето, зима или круглый год. */
export const ROUTE_SEASONS = ['summer', 'winter', 'all_year'] as const;

export type RouteSeason = (typeof ROUTE_SEASONS)[number];

export const ROUTE_SEASON_LABELS: Record<RouteSeason, string> = {
  summer: 'лето',
  winter: 'зима',
  all_year: 'круглогодично',
};

/**
 * Порядок списка маршрутов (21.12.2026, решение заказчика 21.12.2026).
 *
 * Заказчик просил сортировку по рейтингу и по посещаемости — только они.
 * Рейтинг — сумма голосов `+1/-1`, посещаемость — число прохождений
 * (проектные походы и ручные отметки, многократные считаются).
 */
export const ROUTE_LIST_SORTS = ['rating', 'visits'] as const;

export type RouteListSort = (typeof ROUTE_LIST_SORTS)[number];

/**
 * Предел числа ходовых дней в форме.
 *
 * В схеме CHECK только «не меньше одного»: маршрут на год — это не
 * маршрут, а ошибка ввода. Предел ловится в DTO, чтобы не хранить
 * бессмысленные значения и не сортировать по ним.
 */
export const ROUTE_DAYS_MAX = 365;

/** Длина названия маршрута — как у объекта справочника (`objects.name`). */
export const ROUTE_NAME_MAX = 200;

/**
 * Длина описания маршрута. Как и `trips.route_text`, это markdown
 * с токенами объектов `[[object:N]]`; 20000 символов — предел формы похода.
 */
export const ROUTE_DESCRIPTION_MAX = 20000;

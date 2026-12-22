import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  PublicTraceDistrictDto,
  PublicTraceObjectDto,
  PublicTracesDto,
  PublicTraceRouteDto,
  PublicTraceTypeDto,
} from './dto/public-traces.dto';
import { tripVisibleToViewerSql } from '../trips/trip-visibility';

/**
 * Строка запроса «Следов»: один объект и его крайнее посещение.
 *
 * Даты похода приходят из `pg` как `Date`, день ручной отметки — числом;
 * приведение к ISO делает `toTraceObject`.
 */
export interface TraceRow {
  objectId: string;
  name: string;
  type: string;
  districtId: string | null;
  districtName: string | null;
  source: 'trip' | 'manual';
  startsAt: Date | null;
  endsAt: Date | null;
  visitYear: number | null;
  visitMonth: number | null;
  visitDay: number | null;
}

/**
 * Запрос «Следов» (05.12.2026).
 *
 * Собирает объекты, где человек был:
 *  - цель или элемент маршрута (`trip_route_elements`) завершённого похода,
 *    где он именно шёл (`going`);
 *  - ручная отметка «я здесь был» (`object_visits`).
 *
 * **Видимость похода — правило похода.** Закрытый поход не выдаёт места
 * постороннему: объекты из него попадают только владельцу профиля
 * и участникам. Ручные отметки публичны — они и на карточке объекта видны
 * всем, кто вошёл.
 *
 * **Одна строка на объект.** Ходил дважды — показываем крайнее посещение:
 * поход с самой поздней датой начала (без дат — отметкой завершения),
 * ручная отметка — только если походов не было вовсе. Так список отвечает
 * «где я был», а не «сколько раз».
 *
 * **Район — верхняя группа, тип — вложенная.** Объекты без родителя
 * (районы) не «следы»: район — рамка похода, а не место, куда дошёл.
 */
const TRACES_SQL = `
  WITH my_trips AS (
    SELECT t.id, t.starts_at, t.ends_at, t.completed_at
      FROM trips t
      JOIN trip_participants person
        ON person.trip_id = t.id
       AND person.user_id = $2
       AND person.status = 'going'
     WHERE t.completed_at IS NOT NULL
       AND t.cancelled_at IS NULL
       AND ${tripVisibleToViewerSql()}
  ),
  trip_objects AS (
    SELECT m.id AS trip_id,
           m.starts_at,
           m.ends_at,
           m.completed_at,
           t.goal_object_id AS object_id
      FROM my_trips m
      JOIN trips t ON t.id = m.id
     WHERE t.goal_object_id IS NOT NULL
       -- Цель-маршрут — рамка, а не место: в «Следы» идут только объекты
       -- из маршрута самого похода (ниже), не сам маршрут.
       AND NOT EXISTS (
         SELECT 1 FROM routes r WHERE r.object_id = t.goal_object_id
       )
    UNION
    SELECT m.id, m.starts_at, m.ends_at, m.completed_at, e.object_id
      FROM my_trips m
      JOIN trip_route_elements e ON e.trip_id = m.id
     WHERE NOT EXISTS (
       SELECT 1 FROM routes r WHERE r.object_id = e.object_id
     )
  ),
  latest_trip AS (
    SELECT DISTINCT ON (object_id)
           object_id, starts_at, ends_at, trip_id
      FROM trip_objects
     ORDER BY object_id,
              COALESCE(starts_at, completed_at) DESC NULLS LAST,
              trip_id DESC
  ),
  manual AS (
    SELECT v.object_id, v.visit_year, v.visit_month, v.visit_day
      FROM object_visits v
     WHERE v.user_id = $2
  ),
  traces AS (
    SELECT l.object_id,
           'trip'::text AS source,
           l.starts_at,
           l.ends_at,
           NULL::smallint AS visit_year,
           NULL::smallint AS visit_month,
           NULL::smallint AS visit_day
      FROM latest_trip l
     UNION ALL
    SELECT m.object_id,
           'manual',
           NULL::timestamptz,
           NULL::timestamptz,
           m.visit_year,
           m.visit_month,
           m.visit_day
      FROM manual m
     WHERE NOT EXISTS (
       SELECT 1 FROM latest_trip l WHERE l.object_id = m.object_id
     )
  )
  SELECT t.object_id AS "objectId",
         o.name AS "name",
         o.type AS "type",
         o.parent_id AS "districtId",
         district.name AS "districtName",
         t.source,
         t.starts_at AS "startsAt",
         t.ends_at AS "endsAt",
         t.visit_year AS "visitYear",
         t.visit_month AS "visitMonth",
         t.visit_day AS "visitDay"
    FROM traces t
    JOIN objects o ON o.id = t.object_id
    LEFT JOIN objects district ON district.id = o.parent_id
   WHERE o.type <> 'район'
   ORDER BY district.name NULLS LAST, o.type, o.name
`;

/**
 * Ручные отметки маршрутов для блока над районами (22.12.2026).
 *
 * Только ручные строки `route_visits`, без проектных походов: поход по
 * маршруту уже показан в «Активности», а его объекты — в «Следах» ниже.
 * Проектное прохождение снимает ручную отметку, но условие оставлено и
 * здесь: строка не должна всплыть, если удаление когда-то не прошло.
 */
const TRACE_ROUTES_SQL = `
  SELECT r.id, r.name
    FROM route_visits visit
    JOIN routes r ON r.id = visit.route_id
   WHERE visit.user_id = $1
     AND r.deleted_at IS NULL
     AND NOT EXISTS (
       SELECT 1
         FROM trips t
         JOIN trip_participants person
           ON person.trip_id = t.id
          AND person.user_id = $1
          AND person.status = 'going'
        WHERE t.route_id = r.id
          AND t.completed_at IS NOT NULL
          AND t.cancelled_at IS NULL
     )
   ORDER BY r.name ASC
`;

@Injectable()
export class TracesService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * «Следы» человека, сгруппированные по районам и типам.
   *
   * `viewerUserId` нужен для правила видимости закрытых походов:
   * владелец профиля видит их все, гость — только открытые. Ручные
   * отметки маршрутов приходят отдельным списком над районами.
   */
  async tracesOf(
    viewerUserId: string,
    personUserId: string,
  ): Promise<PublicTracesDto> {
    const [rows, routes] = await Promise.all([
      this.dataSource.query(TRACES_SQL, [
        viewerUserId,
        personUserId,
      ]) as Promise<TraceRow[]>,
      this.dataSource.query(TRACE_ROUTES_SQL, [
        personUserId,
      ]) as Promise<PublicTraceRouteDto[]>,
    ]);

    return {
      ...groupTraceRows(rows),
      routes: routes.map((route) => ({
        id: String(route.id),
        name: route.name,
      })),
    };
  }
}

/**
 * Сгруппировать плоские строки в районы → типы.
 *
 * Порядок групп — тот, в котором строки пришли из SQL (район, тип, имя):
 * Map сохраняет порядок вставки, а повторная сортировка здесь только
 * разошлась бы с `ORDER BY`.
 */
export function groupTraceRows(rows: TraceRow[]): PublicTracesDto {
  const districts = new Map<string, PublicTraceDistrictDto>();

  for (const row of rows) {
    const key = row.districtId ?? '';

    let district = districts.get(key);
    if (district === undefined) {
      district = {
        id: row.districtId ?? null,
        name: row.districtName ?? 'Без района',
        total: 0,
        types: [],
      };
      districts.set(key, district);
    }

    district.total += 1;

    let type: PublicTraceTypeDto | undefined = district.types.find(
      (item) => item.type === row.type,
    );
    if (type === undefined) {
      type = { type: row.type, objects: [] };
      district.types.push(type);
    }

    type.objects.push(toTraceObject(row));
  }

  return {
    total: rows.length,
    routes: [],
    districts: [...districts.values()],
  };
}

/** Строка — то, что нужно интерфейсу; формат дат решает он. */
export function toTraceObject(row: TraceRow): PublicTraceObjectDto {
  return {
    id: row.objectId,
    name: row.name,
    type: row.type,
    source: row.source,
    startsAt: row.startsAt === null ? null : new Date(row.startsAt).toISOString(),
    endsAt: row.endsAt === null ? null : new Date(row.endsAt).toISOString(),
    visitYear: row.visitYear === null ? null : Number(row.visitYear),
    visitMonth: row.visitMonth === null ? null : Number(row.visitMonth),
    visitDay: row.visitDay === null ? null : Number(row.visitDay),
  };
}

import type { EntityManager } from 'typeorm';

import type { Trip } from './entities/trip.entity';
import type { TripMealKind } from './trip.types';

/**
 * Публичный слой «Питания»: завхоз, очистка и приёмы первого/последнего дня
 * (Layer 2, 14.12.2026).
 *
 * Вынесено из `TripMealsService` и `TripsService` в общий файл, потому что
 * правила нужны обоим:
 *
 * - **вкладка и API** — питание ведёт завхоз (роль `quartermaster`);
 * - **снятие последнего завхоза** — `setParticipantRoles` должен очистить
 *   публичный слой;
 * - **уход завхоза из похода** — `updateMyStatus`/`removeParticipant`
 *   назначают завхозом организатора.
 *
 * Здесь же — времена приёмов. Часовых поясов в проекте нет (решение
 * заказчика 14.12.2026: «это локальный сайт»), поэтому «местное время
 * похода» — иркутское (UTC+8) круглый год, без перехода на летнее время.
 */

/** Код роли завхоза: существующая роль справочника, отдельного поля нет. */
export const QUARTERMASTER_ROLE_CODE = 'quartermaster';

/** Времена приёмов по местному времени похода. */
const MEAL_HOURS: Record<TripMealKind, number> = {
  breakfast: 8,
  lunch: 13,
  dinner: 19,
};

const MEAL_KINDS: TripMealKind[] = ['breakfast', 'lunch', 'dinner'];

/** Иркутск: UTC+8, без перехода на летнее время. */
const LOCAL_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Скрытый приём: день, приём и были ли в нём данные. */
export interface HiddenMeal {
  dayIndex: number;
  kind: TripMealKind;
  hasData: boolean;
}

/** Есть ли в походе хотя бы один действующий завхоз. */
export async function hasQuartermaster(
  manager: EntityManager,
  tripId: string,
): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `SELECT 1
       FROM trip_participant_roles pr
       JOIN roles r ON r.id = pr.role_id
       JOIN trip_participants p
         ON p.trip_id = pr.trip_id
        AND p.user_id = pr.user_id
        AND p.status <> 'declined'
      WHERE pr.trip_id = $1 AND r.code = $2
      LIMIT 1`,
    [tripId, QUARTERMASTER_ROLE_CODE],
  );

  return rows.length > 0;
}

/**
 * Общественная раскладка не пуста: есть приёмы, пакеты или отметки
 * публичного слоя. Личное и чат не считаются — их очистка не касается.
 */
export async function hasPublicMealData(
  manager: EntityManager,
  tripId: string,
): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `SELECT 1 WHERE
       EXISTS (SELECT 1 FROM trip_meals
                WHERE trip_id = $1 AND eater_user_id IS NULL)
       OR EXISTS (SELECT 1 FROM trip_meal_checks
                   WHERE trip_id = $1 AND eater_user_id IS NULL)
       OR EXISTS (SELECT 1 FROM trip_meal_packages
                   WHERE trip_id = $1 AND eater_user_id IS NULL)
      LIMIT 1`,
    [tripId],
  );

  return rows.length > 0;
}

/**
 * Удалить публичный слой «Питания» целиком.
 *
 * Заказчик 14.12.2026: «общественная раскладка удалится» — meals, dishes,
 * lines, packages, checks, allocations. **Личное и чат не трогаем.**
 * Порядок — от ссылок к владельцам, иначе упрутся внешние ключи.
 */
export async function clearPublicMealPlan(
  manager: EntityManager,
  tripId: string,
): Promise<void> {
  const publicMeals = `SELECT id FROM trip_meals
                        WHERE trip_id = $1 AND eater_user_id IS NULL`;

  await manager.query(
    `DELETE FROM trip_meal_allocations WHERE meal_id IN (${publicMeals})`,
    [tripId],
  );
  await manager.query(
    `DELETE FROM trip_meal_checks WHERE trip_id = $1 AND eater_user_id IS NULL`,
    [tripId],
  );
  await manager.query(
    `DELETE FROM trip_meal_packages WHERE trip_id = $1 AND eater_user_id IS NULL`,
    [tripId],
  );
  await manager.query(
    `DELETE FROM trip_meal_lines WHERE meal_id IN (${publicMeals})`,
    [tripId],
  );
  await manager.query(
    `DELETE FROM trip_meal_dishes WHERE meal_id IN (${publicMeals})`,
    [tripId],
  );
  await manager.query(
    `DELETE FROM trip_meals WHERE trip_id = $1 AND eater_user_id IS NULL`,
    [tripId],
  );
}

/**
 * Была ли у человека роль завхоза до ухода.
 *
 * Нужно, чтобы автоназначение организатора срабатывало только на уходе
 * **завхоза**, а не на отказе любого участника в походе без завхоза.
 */
export async function hadQuartermasterRole(
  manager: EntityManager,
  tripId: string,
  userId: string,
): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `SELECT 1
       FROM trip_participant_roles pr
       JOIN roles r ON r.id = pr.role_id
      WHERE pr.trip_id = $1 AND pr.user_id = $2 AND r.code = $3
      LIMIT 1`,
    [tripId, userId, QUARTERMASTER_ROLE_CODE],
  );

  return rows.length > 0;
}

/**
 * Ушёл единственный завхоз — назначить завхозом организатора.
 *
 * Заказчик 14.12.2026: данные сохраняются, роль переходит организатору.
 * Если у организатора нет строки участия (у «мечты» её нет) или в
 * справочнике нет роли, тихо ничего не делаем: это не повод срывать уход.
 */
export async function ensureOrganizerQuartermaster(
  manager: EntityManager,
  trip: Trip,
): Promise<void> {
  if (await hasQuartermaster(manager, trip.id)) return;

  await manager.query(
    `INSERT INTO trip_participant_roles (trip_id, user_id, role_id)
     SELECT $1, $2, r.id
       FROM roles r
      WHERE r.code = $3
        AND EXISTS (
          SELECT 1 FROM trip_participants p
           WHERE p.trip_id = $1 AND p.user_id = $2
        )
     ON CONFLICT DO NOTHING`,
    [trip.id, trip.organizerUserId, QUARTERMASTER_ROLE_CODE],
  );
}

/** Местные части даты: год, месяц, день — по иркутскому времени. */
function localParts(value: Date): { year: number; month: number; day: number } {
  const local = new Date(value.getTime() + LOCAL_OFFSET_MS);

  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth(),
    day: local.getUTCDate(),
  };
}

/** Время приёма в конкретный день похода — по местному времени. */
function mealTime(
  trip: Trip,
  dayIndex: number,
  kind: TripMealKind,
): Date | null {
  if (!trip.startsAt) return null;

  const start = localParts(trip.startsAt);

  return new Date(
    Date.UTC(
      start.year,
      start.month,
      start.day + dayIndex - 1,
      MEAL_HOURS[kind],
      0,
      0,
      0,
    ) - LOCAL_OFFSET_MS,
  );
}

/**
 * Какие приёмы публичного слоя скрыты на краях похода.
 *
 * Заказчик 14.12.2026:
 * - **стартовый день** — ужин виден всегда; завтрак и обед — только если
 *   их время не раньше старта;
 * - **выездной день** — приём скрыт, если его время позже конца;
 * - средние дни — все три.
 *
 * Личные приёмы не скрываются: правило только для публичного слоя.
 * Данные скрытых приёмов сохраняются, из итогов они исключаются.
 */
export function hiddenMealKinds(
  trip: Trip,
  dayCount: number,
): Array<{ dayIndex: number; kind: TripMealKind }> {
  if (!trip.startsAt || !trip.endsAt || trip.status !== 'decided') return [];

  const hidden: Array<{ dayIndex: number; kind: TripMealKind }> = [];
  const remember = (dayIndex: number, kind: TripMealKind): void => {
    if (hidden.some((row) => row.dayIndex === dayIndex && row.kind === kind)) {
      return;
    }
    hidden.push({ dayIndex, kind });
  };

  for (const kind of MEAL_KINDS) {
    if (dayCount >= 1 && kind !== 'dinner') {
      const startMeal = mealTime(trip, 1, kind);
      if (startMeal !== null && startMeal.getTime() < trip.startsAt.getTime()) {
        remember(1, kind);
      }
    }

    if (dayCount >= 1) {
      const endMeal = mealTime(trip, dayCount, kind);
      if (endMeal !== null && endMeal.getTime() > trip.endsAt.getTime()) {
        remember(dayCount, kind);
      }
    }
  }

  return hidden;
}

import type { DataSource, EntityManager } from 'typeorm';

import { TripAlmanacSnapshot } from './entities/trip-almanac-snapshot.entity';
import {
  composeAlmanacImpressions,
  composeAlmanacSnapshot,
  type AlmanacSnapshotItem,
} from './trip-almanac-snapshot';

/**
 * Сборка снимка Альманаха — общая для двух входов (12.12.2026).
 *
 * Раньше собрать снимок мог только автор похода кнопкой. Заказчик
 * 12.12.2026 решил: **завершение похода сразу даёт готовый альманах**,
 * а кнопка остаётся исправлением. Поэтому сборка вынесена из
 * `TripAlmanacService` в функцию без проверки прав: права проверяют
 * вызывающие — завершение похода (`TripsService.complete`, там автор
 * и так известен) и ручная пересборка (`buildAlmanac`).
 *
 * `changed` — изменилось ли содержимое. Он нужен, чтобы ручная пересборка
 * без правок не рассылала карточку «альманах обновлён»: порядок строк
 * стабилен, повтор даёт тот же список.
 */
export async function writeAlmanacSnapshot(
  dataSource: DataSource,
  tripId: string,
  userId: string,
): Promise<boolean> {
  const manager = dataSource.manager;
  const items = await composeAlmanacSnapshot(manager, tripId);
  const previous = await manager.findOne(TripAlmanacSnapshot, {
    where: { tripId },
  });

  const changed =
    previous === null ||
    JSON.stringify(previous.items ?? []) !== JSON.stringify(items);

  await dataSource.transaction(async (transaction) => {
    await saveSnapshot(transaction, tripId, userId, items);

    // Впечатления вошли в снимок — признак «в альманахе» честен.
    await transaction.query(
      `UPDATE trip_impressions
          SET in_snapshot = true
        WHERE trip_id = $1 AND NOT in_snapshot`,
      [tripId],
    );
  });

  return changed;
}

/**
 * Опубликовать впечатления, не дожидаясь пересборки (12.12.2026).
 *
 * Заказчик: «после сохранения впечатление должно появляться в альманахе
 * без ручной пересборки». Поэтому из снимка заменяются **только строки
 * впечатлений**: скопированные дневники и воспоминания остаются такими,
 * какими их собрал автор, — иначе автосохранение одного участника
 * вытаскивало бы в общий текст чужие недописанные правки.
 *
 * Если снимка ещё нет (отменённый поход, где автора не пересобирал),
 * создаётся снимок только из впечатлений: публиковать чужие черновики
 * без решения автора нельзя.
 */
export async function mergeImpressionsIntoSnapshot(
  dataSource: DataSource,
  tripId: string,
  userId: string,
): Promise<void> {
  const manager = dataSource.manager;
  const impressions = await composeAlmanacImpressions(manager, tripId);

  await dataSource.transaction(async (transaction) => {
    const previous = await transaction.findOne(TripAlmanacSnapshot, {
      where: { tripId },
      lock: { mode: 'pessimistic_write' },
    });

    const items: AlmanacSnapshotItem[] = [
      ...((previous?.items ?? []) as AlmanacSnapshotItem[]).filter(
        (item) => item.kind !== 'impression',
      ),
      ...impressions,
    ];

    await saveSnapshot(transaction, tripId, userId, items);

    await transaction.query(
      `UPDATE trip_impressions
          SET in_snapshot = true
        WHERE trip_id = $1 AND NOT in_snapshot`,
      [tripId],
    );
  });
}

/** Записать снимок: одна строка на поход, повтор — перезапись. */
async function saveSnapshot(
  manager: EntityManager,
  tripId: string,
  userId: string,
  items: AlmanacSnapshotItem[],
): Promise<void> {
  await manager.query(
    `INSERT INTO trip_almanac_snapshots (trip_id, built_at, built_by, items)
     VALUES ($1, now(), $2, $3::jsonb)
     ON CONFLICT (trip_id) DO UPDATE
        SET built_at = now(),
            built_by = EXCLUDED.built_by,
            items = EXCLUDED.items`,
    [tripId, userId, JSON.stringify(items)],
  );
}

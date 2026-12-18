import type { EntityManager } from 'typeorm';

/**
 * Снимок Альманаха (12.12.2026, `almanac.md` §7).
 *
 * Заказчик 07.12.2026: альманах — не живая сборка на чтении, а **снимок**,
 * который автор похода собирает и пересобирает кнопкой. Поэтому строка
 * снимка — не ссылка на источник, а его копия: текст, автор, дата и время
 * на момент сборки. Участник может править запись или впечатление когда
 * угодно — снимок от этого не меняется, пока автор не пересоберёт.
 *
 * Источники (`kind`):
 *
 * - `diary` — запись дневника с пометкой «в альманах» (пометка остаётся
 *   в дневнике, это по-прежнему согласие автора);
 * - `memory` — «воспоминание по дням» (`trip_almanac_entries`), с фото;
 * - `impression` — «впечатления», по одному на участника. Они всегда
 *   в конце: заказчик просил добавлять их «в конец альманаха, после
 *   записей дневников».
 *
 * `occurredAt` — когда строка написана: для дневника и воспоминания это
 * `created_at`, для впечатления — тоже `created_at` (время первой
 * отправки). Порядок внутри сборки — по `occurredAt`, затем по `id`,
 * чтобы повторная сборка без правок давала тот же список.
 */
export type AlmanacSnapshotKind = 'diary' | 'memory' | 'impression';

export interface AlmanacSnapshotAuthor {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AlmanacSnapshotItem {
  /** `kind:sourceId` — стабильный ключ строки в снимке. */
  id: string;
  kind: AlmanacSnapshotKind;
  /** Id источника: записи дневника, воспоминания или впечатления. */
  sourceId: string;
  body: string;
  occurredAt: string;
  author: AlmanacSnapshotAuthor;
  /**
   * Фото воспоминания — адреса на момент сборки. У дневниковых строк
   * их нет (фото записи личные), у впечатлений форма без картинок.
   */
  photos: string[];
}

interface SnapshotRow {
  id: string;
  body: string;
  createdAt: string | Date;
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/**
 * «Впечатления» отдельной пачкой (12.12.2026).
 *
 * Вынесено из общей сборки, потому что у впечатлений своё правило:
 * они публикуются **сразу**, без пересборки (решение заказчика 12.12.2026).
 * Секция альманаха после сохранения дописывает только их, не трогая
 * скопированные дневники и воспоминания.
 */
export async function composeAlmanacImpressions(
  manager: EntityManager,
  tripId: string,
): Promise<AlmanacSnapshotItem[]> {
  const impressionRows = (await manager.query(
    `SELECT i.id,
            i.body,
            i.created_at  AS "createdAt",
            i.user_id     AS "userId",
            u.display_name AS "displayName",
            u.avatar_url   AS "avatarUrl"
       FROM trip_impressions i
       JOIN users u ON u.id = i.user_id
      WHERE i.trip_id = $1
      ORDER BY i.created_at ASC, i.id ASC`,
    [tripId],
  )) as SnapshotRow[];

  return impressionRows
    .map(
      (row): AlmanacSnapshotItem => ({
        id: `impression:${row.id}`,
        kind: 'impression',
        sourceId: row.id,
        body: row.body,
        occurredAt: new Date(row.createdAt).toISOString(),
        author: {
          userId: row.userId,
          displayName: row.displayName ?? 'Неизвестный',
          avatarUrl: row.avatarUrl ?? null,
        },
        photos: [],
      }),
    )
    .sort(
      (left, right) =>
        left.occurredAt.localeCompare(right.occurredAt) ||
        left.id.localeCompare(right.id),
    );
}

/**
 * Собрать строки снимка из текущего состояния источников.
 *
 * Читает три таблицы и фото воспоминаний. Ничего не пишет: запись снимка —
 * забота вызывающего сервиса, вместе с признаком «в снимке» у впечатлений.
 */
export async function composeAlmanacSnapshot(
  manager: EntityManager,
  tripId: string,
): Promise<AlmanacSnapshotItem[]> {
  const [diaryRows, memoryRows, impressionRows, photoRows] =
    await Promise.all([
      manager.query(
        `SELECT e.id,
                e.body,
                e.created_at  AS "createdAt",
                e.user_id     AS "userId",
                u.display_name AS "displayName",
                u.avatar_url   AS "avatarUrl"
           FROM trip_diary_entries e
           JOIN users u ON u.id = e.user_id
          WHERE e.trip_id = $1
            AND e.shared_with_trip
            AND e.deleted_at IS NULL
          ORDER BY e.created_at ASC, e.id ASC`,
        [tripId],
      ) as Promise<SnapshotRow[]>,
      manager.query(
        `SELECT a.id,
                a.body,
                a.created_at  AS "createdAt",
                a.user_id     AS "userId",
                u.display_name AS "displayName",
                u.avatar_url   AS "avatarUrl"
           FROM trip_almanac_entries a
           JOIN users u ON u.id = a.user_id
          WHERE a.trip_id = $1
          ORDER BY a.created_at ASC, a.id ASC`,
        [tripId],
      ) as Promise<SnapshotRow[]>,
      manager.query(
        `SELECT i.id,
                i.body,
                i.created_at  AS "createdAt",
                i.user_id     AS "userId",
                u.display_name AS "displayName",
                u.avatar_url   AS "avatarUrl"
           FROM trip_impressions i
           JOIN users u ON u.id = i.user_id
          WHERE i.trip_id = $1
          ORDER BY i.created_at ASC, i.id ASC`,
        [tripId],
      ) as Promise<SnapshotRow[]>,
      manager.query(
        `SELECT a.entry_id AS "entryId", p.url
           FROM trip_almanac_photos a
           JOIN photos p ON p.id = a.photo_id
          WHERE a.trip_id = $1
          ORDER BY a.position ASC, a.id ASC`,
        [tripId],
      ) as Promise<Array<{ entryId: string; url: string }>>,
    ]);

  const photosByEntry = new Map<string, string[]>();
  for (const row of photoRows) {
    const list = photosByEntry.get(row.entryId) ?? [];
    list.push(row.url);
    photosByEntry.set(row.entryId, list);
  }

  function snapshotItem(
    kind: AlmanacSnapshotKind,
    row: SnapshotRow,
  ): AlmanacSnapshotItem {
    return {
      id: `${kind}:${row.id}`,
      kind,
      sourceId: row.id,
      body: row.body,
      occurredAt: new Date(row.createdAt).toISOString(),
      author: {
        userId: row.userId,
        displayName: row.displayName ?? 'Неизвестный',
        avatarUrl: row.avatarUrl ?? null,
      },
      photos: kind === 'memory' ? (photosByEntry.get(row.id) ?? []) : [],
    };
  }

  /**
   * Записи дневников и воспоминания перемешаны по времени: «сортировка
   * по датам», как просил заказчик. Впечатления — отдельной пачкой
   * в конце, тоже по времени.
   */
  const authored = [
    ...diaryRows.map((row) => snapshotItem('diary', row)),
    ...memoryRows.map((row) => snapshotItem('memory', row)),
  ].sort(
    (left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) ||
      left.id.localeCompare(right.id),
  );

  const impressions = impressionRows
    .map((row) => snapshotItem('impression', row))
    .sort(
      (left, right) =>
        left.occurredAt.localeCompare(right.occurredAt) ||
        left.id.localeCompare(right.id),
    );

  return [...authored, ...impressions];
}

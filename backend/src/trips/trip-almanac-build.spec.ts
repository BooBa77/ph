import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';

import { TripAlmanacService } from './trip-almanac.service';
import { TripAlmanacSnapshot } from './entities/trip-almanac-snapshot.entity';
import { TripImpression } from './entities/trip-impression.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import type { NotificationsService } from './notifications.service';
import type { TripCoverService } from './trip-cover.service';
import type { TripEventsService } from './trip-events.service';
import type { TripPhotosService } from './trip-photos.service';
import type { TripsService } from './trips.service';

/**
 * Снимок Альманаха и «впечатления» (12.12.2026, `almanac.md` §7).
 *
 * Проверяются ровно те обещания заказчика, из-за которых шаг делался:
 *
 * - собирает и пересобирает снимок **только автор похода**;
 * - снимок — копия: он не меняется от правок участников, пока автор
 *   не пересоберёт;
 * - пересборка без правок идемпотентна — тот же список строк;
 * - гость получает только снимок, живые строки и черновики — нет;
 * - впечатления идут в конец, после дневников и воспоминаний.
 */
const TRIP_ID = '6001';
const ANNA = '9bd2e553-4321-4877-a6ab-71b991d942b1';
const BORIS = '4c644442-9738-4fed-8a82-393bcce699da';
const VERA = '0f5bbd57-4c1e-4c1e-9f5d-1e36f2f6e3a1';

const DIARY_ID = '6a1f3a84-1111-4111-8111-111111111111';
const MEMORY_ID = '7b2f3a84-2222-4222-8222-222222222222';
const MEMORY_OLD_ID = '7b2f3a84-9999-4999-8999-999999999999';
const IMPRESSION_ID = '8c3f3a84-3333-4333-8333-333333333333';

interface SourceRow {
  id: string;
  body: string;
  createdAt: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

interface Harness {
  diary: SourceRow[];
  memories: SourceRow[];
  impressions: SourceRow[];
  participant: { status: string } | null;
  snapshot: {
    builtAt: Date;
    items: unknown[];
    builtBy: string | null;
  } | null;
  queries: Array<{ sql: string; params: unknown[] }>;
  notified: boolean;
  service: TripAlmanacService;
  trips: { getVisibleTrip: ReturnType<typeof vi.fn> };
}

function row(
  id: string,
  body: string,
  createdAt: string,
  userId: string,
  displayName: string,
): SourceRow {
  return { id, body, createdAt, userId, displayName, avatarUrl: null };
}

/** Воспоминание: у него есть `updatedAt`, место и день — их читает выдача. */
function memoryRow(
  id: string,
  body: string,
  createdAt: string,
  userId: string,
  displayName: string,
): SourceRow & { updatedAt: string; placement: string; dayIndex: number } {
  return {
    ...row(id, body, createdAt, userId, displayName),
    updatedAt: createdAt,
    placement: 'after',
    dayIndex: 0,
  };
}

function harness(): Harness {
  const state = {
    diary: [row(DIARY_ID, 'Дошли до озера.', '2026-11-16T03:00:00.000Z', ANNA, 'Анна')],
    memories: [
      memoryRow(MEMORY_ID, 'Вечером был закат.', '2026-11-16T12:00:00.000Z', BORIS, 'Михаил'),
      memoryRow(MEMORY_OLD_ID, 'Сборы до похода.', '2026-11-10T09:00:00.000Z', ANNA, 'Анна'),
    ],
    impressions: [
      row(IMPRESSION_ID, 'Спасибо всем!', '2026-11-19T18:00:00.000Z', BORIS, 'Михаил'),
    ],
    participant: { status: 'going' } as { status: string } | null,
    snapshot: null as Harness['snapshot'],
    queries: [] as Array<{ sql: string; params: unknown[] }>,
    notified: false,
  };

  const manager = {
    findOne: vi.fn(async (entity: unknown, options?: { where?: { userId?: string } }) => {
      if (entity === TripParticipant) {
        // Строка состава — только у Бориса: Анна организатор без строки,
        // Вера гость.
        return options?.where?.userId === BORIS ? state.participant : null;
      }
      if (entity === TripAlmanacSnapshot) {
        return state.snapshot
          ? { ...state.snapshot, tripId: TRIP_ID }
          : null;
      }
      if (entity === TripImpression) {
        const mine = state.impressions.find((item) => item.userId === BORIS);
        return mine
          ? {
              id: mine.id,
              body: mine.body,
              createdAt: new Date(mine.createdAt),
              updatedAt: new Date(mine.createdAt),
              inSnapshot: true,
            }
          : null;
      }
      return null;
    }),
    query: vi.fn(async (sql: string, params: unknown[]) => {
      state.queries.push({ sql, params });

      if (sql.includes('FROM trip_diary_entries e')) return state.diary;
      if (sql.includes('FROM trip_almanac_entries a')) return state.memories;
      if (sql.includes('FROM trip_impressions i')) return state.impressions;
      if (sql.includes('FROM trip_almanac_photos')) return [];
      return [];
    }),
  };

  /**
   * Транзакция сборки: `INSERT ... ON CONFLICT` кладёт снимок в фейковое
   * хранилище — следующая `GET /almanac` читает уже его, как настоящая база.
   */
  const transaction = async (
    run: (transaction: {
      findOne: typeof manager.findOne;
      query: (sql: string, params: unknown[]) => Promise<unknown>;
    }) => Promise<void>,
  ): Promise<void> => {
    await run({
      findOne: manager.findOne,
      query: async (sql: string, params: unknown[]) => {
        state.queries.push({ sql, params });
        if (sql.includes('INSERT INTO trip_almanac_snapshots')) {
          state.snapshot = {
            builtAt: new Date('2026-12-12T09:00:00.000Z'),
            builtBy: String(params[1]),
            items: JSON.parse(String(params[2])) as unknown[],
          };
        }
        return [];
      },
    });
  };

  const dataSource = {
    manager,
    transaction,
    query: vi.fn(async (sql: string, params: unknown[]) => {
      state.queries.push({ sql, params });
      return [];
    }),
  } as unknown as DataSource;

  const trips = {
    getVisibleTrip: vi.fn().mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: ANNA,
      completedAt: new Date('2026-11-18T20:00:00.000Z'),
      cancelledAt: null,
      photoUrl: null,
    }),
  };

  const notifications = {} as NotificationsService;
  const events = { emitAlmanac: vi.fn() } as unknown as TripEventsService;
  const photos = {
    countPersonPhotos: vi.fn().mockResolvedValue(0),
  } as unknown as TripPhotosService;
  const cover = {
    getCover: vi.fn().mockResolvedValue({
      photoUrl: null,
      canPropose: false,
      canChoose: false,
      proposals: [],
    }),
  } as unknown as TripCoverService;

  const service = new TripAlmanacService(
    dataSource,
    trips as unknown as TripsService,
    notifications,
    events,
    photos,
    cover,
  );

  // Уведомление подменяем на флажок: сама рассылка проверяется отдельно.
  (service as unknown as { notifyAlmanac: () => Promise<void> }).notifyAlmanac =
    async () => {
      state.notified = true;
    };

  return {
    get diary() {
      return state.diary;
    },
    set diary(value: SourceRow[]) {
      state.diary = value;
    },
    get memories() {
      return state.memories;
    },
    set memories(value: SourceRow[]) {
      state.memories = value;
    },
    get impressions() {
      return state.impressions;
    },
    get participant() {
      return state.participant;
    },
    set participant(value: { status: string } | null) {
      state.participant = value;
    },
    get snapshot() {
      return state.snapshot;
    },
    set snapshot(value: Harness['snapshot']) {
      state.snapshot = value;
    },
    get queries() {
      return state.queries;
    },
    get notified() {
      return state.notified;
    },
    set notified(value: boolean) {
      state.notified = value;
    },
    service,
    trips,
  } as Harness;
}

describe('TripAlmanacService: сборка снимка', () => {
  let test: Harness;

  beforeEach(() => {
    test = harness();
  });

  it('собирать может только автор похода', async () => {
    test.participant = { status: 'going' };

    await expect(
      test.service.buildAlmanac(BORIS, Number(TRIP_ID)),
    ).rejects.toThrow('Собирать альманах может только автор похода');
  });

  it('снимок собирается из дневников, воспоминаний и впечатлений; впечатления — в конце', async () => {
    const almanac = await test.service.buildAlmanac(ANNA, Number(TRIP_ID));

    expect(almanac.canBuild).toBe(true);
    expect(almanac.snapshot).not.toBeNull();

    const items = almanac.snapshot?.items ?? [];
    expect(items.map((item) => item.kind)).toEqual([
      'memory',
      'diary',
      'memory',
      'impression',
    ]);
    // «По датам»: сборы до похода, день похода, вечер, потом впечатление.
    expect(items.map((item) => item.occurredAt)).toEqual([
      '2026-11-10T09:00:00.000Z',
      '2026-11-16T03:00:00.000Z',
      '2026-11-16T12:00:00.000Z',
      '2026-11-19T18:00:00.000Z',
    ]);
    expect(items.at(-1)).toMatchObject({
      kind: 'impression',
      sourceId: IMPRESSION_ID,
      author: { displayName: 'Михаил' },
    });

    // Признак «в снимке» ставится всем вошедшим впечатлениям.
    expect(
      test.queries.some(
        (query) =>
          query.sql.includes('UPDATE trip_impressions') &&
          query.sql.includes('in_snapshot = true'),
      ),
    ).toBe(true);
  });

  it('снимок не меняется от правок участников до пересборки', async () => {
    const first = await test.service.buildAlmanac(ANNA, Number(TRIP_ID));
    const snapshotBefore = first.snapshot?.items.find(
      (item) => item.sourceId === MEMORY_ID,
    );
    expect(snapshotBefore?.body).toBe('Вечером был закат.');

    // Участник правит воспоминание и впечатление, дневник помечается заново.
    test.memories = test.memories.map((item) =>
      item.id === MEMORY_ID ? { ...item, body: 'Закат был совсем другой.' } : item,
    );
    test.diary = [];

    const afterEdit = await test.service.getAlmanac(BORIS, Number(TRIP_ID));
    const snapshotAfter = afterEdit.snapshot?.items.find(
      (item) => item.sourceId === MEMORY_ID,
    );

    // Снимок читается из таблицы, а не собирается на чтении.
    expect(snapshotAfter?.body).toBe('Вечером был закат.');
    expect(
      afterEdit.entries.find((entry) => entry.id === MEMORY_ID)?.body,
    ).toBe('Закат был совсем другой.');
  });

  it('пересборка после правки обновляет снимок', async () => {
    await test.service.buildAlmanac(ANNA, Number(TRIP_ID));

    test.memories = test.memories.map((item) =>
      item.id === MEMORY_ID ? { ...item, body: 'Закат был совсем другой.' } : item,
    );

    const rebuilt = await test.service.buildAlmanac(ANNA, Number(TRIP_ID));

    expect(
      rebuilt.snapshot?.items.find((item) => item.sourceId === MEMORY_ID)?.body,
    ).toBe('Закат был совсем другой.');
  });

  it('пересборка без правок идемпотентна и не шлёт уведомление', async () => {
    const first = await test.service.buildAlmanac(ANNA, Number(TRIP_ID));
    // Первая сборка — новый снимок: о нём участники узнают карточкой.
    expect(test.notified).toBe(true);

    test.notified = false;
    const second = await test.service.buildAlmanac(ANNA, Number(TRIP_ID));

    expect(second.snapshot?.items).toEqual(first.snapshot?.items);
    // Ничего не изменилось — второй карточки о том же нет.
    expect(test.notified).toBe(false);
  });

  it('гость видит только снимок, а не живые строки', async () => {
    await test.service.buildAlmanac(ANNA, Number(TRIP_ID));

    test.participant = null;
    const guestView = await test.service.getAlmanac(VERA, Number(TRIP_ID));

    expect(guestView.entries).toEqual([]);
    expect(guestView.canWrite).toBe(false);
    expect(guestView.canBuild).toBe(false);
    expect(guestView.snapshot?.items).toHaveLength(4);
  });
});

describe('TripAlmanacService: впечатления', () => {
  let test: Harness;

  beforeEach(() => {
    test = harness();
  });

  it('гость не может писать, участник — может', async () => {
    const guest = await test.service.getImpressions(VERA, Number(TRIP_ID));
    expect(guest.canWrite).toBe(false);

    // Гость без строки в составе упирается в 403, а не в 201.
    await expect(
      test.service.saveImpression(VERA, Number(TRIP_ID), { body: 'Привет' }),
    ).rejects.toThrow('Альманах похода доступен только его участникам');

    await test.service.saveImpression(BORIS, Number(TRIP_ID), {
      body: 'Спасибо всем!',
    });
  });

  it('сохраняет одно сообщение на человека — upsert, а не вторая строка', async () => {
    await test.service.saveImpression(BORIS, Number(TRIP_ID), {
      body: 'Спасибо всем!',
    });

    const insert = test.queries.find((query) =>
      query.sql.includes('INSERT INTO trip_impressions'),
    );
    expect(insert?.sql).toContain('ON CONFLICT (trip_id, user_id) DO UPDATE');
  });

  it('впечатление публикуется сразу — снимок дописывается без пересборки', async () => {
    await test.service.saveImpression(BORIS, Number(TRIP_ID), {
      body: 'Спасибо всем!',
    });

    const saved = test.queries.find((query) =>
      query.sql.includes('INSERT INTO trip_almanac_snapshots'),
    );
    expect(saved).toBeTruthy();

    // В снимок попало только впечатление: чужие черновики не публикуются.
    const items = JSON.parse(String(saved?.params[2])) as Array<{
      kind: string;
      body: string;
    }>;
    expect(items.map((item) => item.kind)).toEqual(['impression']);
    expect(items[0]?.body).toContain('Спасибо');
  });

  it('пустое впечатление — 400', async () => {
    await expect(
      test.service.saveImpression(BORIS, Number(TRIP_ID), { body: '   ' }),
    ).rejects.toThrow('Впечатление не может быть пустым');
  });
});

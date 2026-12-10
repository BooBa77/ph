import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import sharp from 'sharp';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { ConversationEventsService } from './../src/trips/conversation-events.service';
import type { ConversationEvent } from './../src/trips/conversation-events.service';

/**
 * «Дневник» похода (e2e) — 16.11.2026.
 *
 * Заказчик: «это личная закладка, выглядит как большой чат… Дневник
 * ведётся онлайн и оффлайн (синхронизация при возвращении связи)».
 *
 * Здесь проверяется API, а не экран:
 *
 * 1. **Записи личные.** У каждого участника свой дневник: организатор
 *    не видит записей других, и никто не видит чужих.
 * 2. **Синхронизация идемпотентна.** Повторная отправка той же пачки
 *    после обрыва не создаёт дубль и ничего не меняет.
 * 3. **Побеждает более поздняя правка.** Старая копия с другого
 *    устройства не затирает новую, а более поздняя — применяется.
 * 4. **Удаление — могильник.** Запись исчезает из чтения, а старая
 *    копия, отправленная позже, её не воскрешает.
 * 5. **Чужие не пускают.** Посторонний получает 403 и на чтение,
 *    и на синхронизацию; отказавшийся от участия — тоже.
 * 6. **Мусор отвергается словами**: пустая запись, правка раньше
 *    создания, не-UUID.
 * 7. **Альманах — секция «Гостевой», а не вкладка** (22.11.2026).
 *    Собирается после завершения из помеченных записей и воспоминаний
 *    участников; до завершения — 409; запись со снятой пометкой исчезает;
 *    старый клиент без поля пометку не переключает; видит альманах и гость
 *    завершённого похода; воспоминание живёт в своём слоте (одно на день)
 *    и правится без смены места; удаляет строки только организатор;
 *    после возвращения дневник не пополняется.
 *
 * Поход, состав и участники заводятся напрямую в базе: правила походов
 * проверены в `trips.e2e-spec.ts`, здесь важно поведение дневника.
 */
describe('Дневник похода (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let organizerId: string;
  let organizerToken: string;
  let memberId: string;
  let memberToken: string;
  let declinedToken: string;
  let strangerToken: string;

  let objectId: string;
  let tripId: string;
  let almanacTripId: string;
  let lastCode: string | null = null;

  const organizerEmail = `diary-e2e-org-${Date.now()}@example.com`;
  const memberEmail = `diary-e2e-member-${Date.now()}@example.com`;
  const declinedEmail = `diary-e2e-declined-${Date.now()}@example.com`;
  const strangerEmail = `diary-e2e-stranger-${Date.now()}@example.com`;

  async function login(mail: string): Promise<{ token: string; id: string }> {
    await request(app.getHttpServer())
      .post('/api/auth/request-code')
      .send({ email: mail })
      .expect(200);

    const verified = await request(app.getHttpServer())
      .post('/api/auth/verify-code')
      .send({ email: mail, code: lastCode })
      .expect(200);

    return {
      token: verified.body.accessToken as string,
      id: verified.body.user.id as string,
    };
  }

  function call(
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    token: string,
    body?: unknown,
  ) {
    const agent = request(app.getHttpServer())[method](path).set(
      'Authorization',
      `Bearer ${token}`,
    );

    return body === undefined ? agent : agent.send(body as object);
  }

  function diary(token: string) {
    return call('get', `/api/trips/${tripId}/diary`, token);
  }

  function sync(token: string, entries: unknown[]) {
    return call('post', `/api/trips/${tripId}/diary/sync`, token, { entries });
  }

  /** Синхронизация в произвольный поход: альманах проверяется на втором. */
  function syncOn(id: string, token: string, entries: unknown[]) {
    return call('post', `/api/trips/${id}/diary/sync`, token, { entries });
  }

  function almanac(token: string, id: string = almanacTripId) {
    return call('get', `/api/trips/${id}/almanac`, token);
  }

  /** Создать воспоминание в слоте: до похода, день N или в конце. */
  function createMemory(
    token: string,
    place: { placement: string; dayIndex?: number },
    body: string,
  ) {
    return call('post', `/api/trips/${almanacTripId}/almanac/entries`, token, {
      ...place,
      body,
    });
  }

  function editMemory(token: string, entryId: string, body: string) {
    return call(
      'put',
      `/api/trips/${almanacTripId}/almanac/entries/${entryId}`,
      token,
      { body },
    );
  }

  function deleteMemory(token: string, entryId: string) {
    return call(
      'delete',
      `/api/trips/${almanacTripId}/almanac/entries/${entryId}`,
      token,
    );
  }

  /** Собрать (или пересобрать) снимок альманаха — право автора похода. */
  function buildAlmanac(token: string) {
    return call('post', `/api/trips/${almanacTripId}/almanac/build`, token);
  }

  /** Секция «Впечатления»: моё сообщение и права. */
  function impressions(token: string) {
    return call('get', `/api/trips/${almanacTripId}/impressions`, token);
  }

  /** Сохранить своё впечатление: одно на человека, повтор дописывает. */
  function saveImpression(token: string, body: string) {
    return call(
      'put',
      `/api/trips/${almanacTripId}/impressions/mine`,
      token,
      { body },
    );
  }

  /** Настоящая картинка: sharp на сервере должен её прочитать. */
  async function makeJpeg(): Promise<Buffer> {
    return sharp({
      create: {
        width: 600,
        height: 400,
        channels: 3,
        background: '#aa6633',
      },
    })
      .jpeg()
      .toBuffer();
  }

  /** Загрузить фото воспоминания: `photoId` — UUID с устройства. */
  function uploadMemoryPhoto(
    token: string,
    entryId: string,
    photoId: string,
    image: Buffer,
  ) {
    return request(app.getHttpServer())
      .put(
        `/api/trips/${almanacTripId}/almanac/entries/${entryId}/photos/${photoId}`,
      )
      .set('Authorization', `Bearer ${token}`)
      .attach('file', image, {
        filename: 'memory.jpg',
        contentType: 'image/jpeg',
      });
  }

  /**
   * Активные карточки альманаха у человека.
   *
   * С 24.11.2026 уведомление альманаха — строка `notifications`, а не личное
   * сообщение: непрочитанных в переписке больше нет, и проверять дедупликацию
   * надо по карточкам (§14.2).
   */
  async function almanacCards(userId: string): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT count(*)::int AS "n" FROM "notifications"
        WHERE "recipient_user_id" = $1 AND "trip_id" = $2
          AND "kind" = 'almanac_changed' AND "archived_at" IS NULL`,
      [userId, almanacTripId],
    )) as Array<{ n: number }>;

    return rows[0]?.n ?? 0;
  }

  /** Запись в том виде, в каком её пришлёт устройство. */
  function entry(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: randomUUID(),
      body: 'Первый день: вышли на тропу.',
      createdAt: '2026-11-16T03:00:00.000Z',
      updatedAt: '2026-11-16T03:00:00.000Z',
      deletedAt: null,
      ...overrides,
    };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SmtpService)
      .useValue({ sendEmail: vi.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();

    dataSource = moduleFixture.get(DataSource);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const organizer = await login(organizerEmail);
    organizerToken = organizer.token;
    organizerId = organizer.id;

    const member = await login(memberEmail);
    memberToken = member.token;
    memberId = member.id;

    const declined = await login(declinedEmail);
    declinedToken = declined.token;

    const stranger = await login(strangerEmail);
    strangerToken = stranger.token;

    objectId = (
      await dataSource.query(
        `INSERT INTO objects (name, type) VALUES ('Вершина для дневника', 'вершина') RETURNING id`,
      )
    )[0].id;

    tripId = (
      await dataSource.query(
        `INSERT INTO trips (organizer_user_id, goal_object_id, route_text,
                            status, starts_at, ends_at, visibility)
         VALUES ($1, $2, '', 'decided', now() + interval '2 days',
                 now() + interval '4 days', 'public') RETURNING id`,
        [organizerId, objectId],
      )
    )[0].id;

    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going'), ($1, $3, 'going'), ($1, $4, 'declined')`,
      [tripId, organizerId, memberId, declined.id],
    );

    // Второй поход — уже завершённый: альманах собирается только после
    // `completed_at`, а портить основной поход означало бы погасить
    // проверки дневника, которые идут до конца файла.
    almanacTripId = (
      await dataSource.query(
        `INSERT INTO trips (organizer_user_id, goal_object_id, route_text,
                            status, starts_at, ends_at, visibility,
                            completed_at)
         VALUES ($1, $2, '', 'decided', now() + interval '2 days',
                 now() + interval '4 days', 'public', now()) RETURNING id`,
        [organizerId, objectId],
      )
    )[0].id;

    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going'), ($1, $3, 'going')`,
      [almanacTripId, organizerId, memberId],
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query('DELETE FROM trips WHERE id = ANY($1)', [
        [tripId, almanacTripId],
      ]);
      await dataSource.query('DELETE FROM objects WHERE id = $1', [objectId]);
    }
    await app?.close();
  });

  it('дневник участника начинается пустым', async () => {
    const response = await diary(organizerToken).expect(200);

    expect(response.body.entries).toEqual([]);
  });

  it('создание приходит синхронизацией и читается обратно', async () => {
    const created = entry({ body: 'День 1: дошли до озера.' });

    const saved = await sync(organizerToken, [created]).expect(200);
    expect(saved.body.entries).toHaveLength(1);
    expect(saved.body.entries[0]).toMatchObject({
      id: created.id,
      body: 'День 1: дошли до озера.',
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    });

    const read = await diary(organizerToken).expect(200);
    expect(read.body.entries).toHaveLength(1);
    expect(read.body.entries[0].id).toBe(created.id);
  });

  it('повторная отправка той же пачки не создаёт дубль', async () => {
    const created = entry({ body: 'Повторная отправка.' });

    await sync(organizerToken, [created]).expect(200);
    const again = await sync(organizerToken, [created]).expect(200);

    expect(
      again.body.entries.filter(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toHaveLength(1);
  });

  it('дневники участников не смешиваются', async () => {
    const mine = entry({ body: 'Это мой личный дневник.' });
    await sync(memberToken, [mine]).expect(200);

    const memberDiary = await diary(memberToken).expect(200);
    expect(memberDiary.body.entries.map((row: { id: string }) => row.id)).toEqual(
      [mine.id],
    );

    const organizerDiary = await diary(organizerToken).expect(200);
    expect(
      organizerDiary.body.entries.some(
        (row: { id: string }) => row.id === mine.id,
      ),
    ).toBe(false);
    expect(
      organizerDiary.body.entries.some(
        (row: { body: string }) => row.body === 'Это мой личный дневник.',
      ),
    ).toBe(false);
  });

  it('более поздняя правка применяется, старая — нет', async () => {
    const created = entry({
      body: 'Черновик записи.',
      createdAt: '2026-11-16T04:00:00.000Z',
      updatedAt: '2026-11-16T04:00:00.000Z',
    });
    await sync(organizerToken, [created]).expect(200);

    const edited = {
      ...created,
      body: 'Отредактированная запись.',
      updatedAt: '2026-11-16T05:00:00.000Z',
    };

    const applied = await sync(organizerToken, [edited]).expect(200);
    expect(
      applied.body.entries.find((row: { id: string }) => row.id === created.id)
        ?.body,
    ).toBe('Отредактированная запись.');

    // Старая копия с другого устройства: отметка времени раньше серверной.
    const stale = {
      ...created,
      body: 'Старая версия из офлайна.',
      updatedAt: '2026-11-16T04:30:00.000Z',
    };

    const kept = await sync(organizerToken, [stale]).expect(200);
    expect(
      kept.body.entries.find((row: { id: string }) => row.id === created.id)
        ?.body,
    ).toBe('Отредактированная запись.');
  });

  it('удаление уносит запись, а старая копия её не воскрешает', async () => {
    const created = entry({
      body: 'Эту запись удалят.',
      createdAt: '2026-11-16T06:00:00.000Z',
      updatedAt: '2026-11-16T06:00:00.000Z',
    });
    await sync(organizerToken, [created]).expect(200);

    const deleted = {
      ...created,
      updatedAt: '2026-11-16T06:10:00.000Z',
      deletedAt: '2026-11-16T06:10:00.000Z',
    };

    const afterDelete = await sync(organizerToken, [deleted]).expect(200);
    expect(
      afterDelete.body.entries.some(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toBe(false);

    // Устройство, которое о удалении ещё не знает, присылает старую копию.
    const stale = {
      ...created,
      updatedAt: '2026-11-16T06:05:00.000Z',
      deletedAt: null,
    };
    const stillDeleted = await sync(organizerToken, [stale]).expect(200);
    expect(
      stillDeleted.body.entries.some(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toBe(false);
  });

  it('посторонний не читает и не пишет дневник', async () => {
    await diary(strangerToken).expect(403);
    await sync(strangerToken, [entry()]).expect(403);
  });

  it('отказавшийся от участия дневник не ведёт', async () => {
    await diary(declinedToken).expect(403);
    await sync(declinedToken, [entry()]).expect(403);
  });

  it('пустая запись отвергается словами', async () => {
    const response = await sync(organizerToken, [entry({ body: '   ' })]).expect(
      400,
    );

    expect(response.body.message).toContain('не может быть пустой');
  });

  it('правка раньше создания отвергается', async () => {
    const response = await sync(organizerToken, [
      entry({
        createdAt: '2026-11-16T07:00:00.000Z',
        updatedAt: '2026-11-16T06:00:00.000Z',
      }),
    ]).expect(400);

    expect(response.body.message).toContain('противоречиво');
  });

  it('запись без UUID с устройства отвергается', async () => {
    await sync(organizerToken, [entry({ id: 'not-a-uuid' })]).expect(400);
  });

  it('пометка «в альманах» по умолчанию включена', async () => {
    const created = entry({ body: 'Запись без пометки в теле.' });
    const saved = await sync(organizerToken, [created]).expect(200);

    expect(
      saved.body.entries.find((row: { id: string }) => row.id === created.id)
        ?.sharedWithTrip,
    ).toBe(true);
  });

  it('до завершения похода альманах не собирается', async () => {
    const response = await almanac(organizerToken, tripId).expect(409);

    expect(response.body.message).toContain('после завершения');
  });

  it('в альманах попадают только помеченные записи, с автором', async () => {
    const shared = entry({
      body: 'В альманах: первый день.',
      createdAt: '2026-11-16T03:00:00.000Z',
      updatedAt: '2026-11-16T03:00:00.000Z',
      sharedWithTrip: true,
    });
    const hidden = entry({
      body: 'В альманах нельзя.',
      createdAt: '2026-11-16T03:10:00.000Z',
      updatedAt: '2026-11-16T03:10:00.000Z',
      sharedWithTrip: false,
    });
    const fromMember = entry({
      body: 'В альманах: заметка второго автора.',
      createdAt: '2026-11-16T04:00:00.000Z',
      updatedAt: '2026-11-16T04:00:00.000Z',
      sharedWithTrip: true,
    });

    await syncOn(almanacTripId, organizerToken, [shared, hidden]).expect(200);
    await syncOn(almanacTripId, memberToken, [fromMember]).expect(200);

    const response = await almanac(organizerToken).expect(200);
    const bodies = response.body.entries.map(
      (row: { body: string }) => row.body,
    );

    expect(bodies).toEqual([
      'В альманах: первый день.',
      'В альманах: заметка второго автора.',
    ]);
    expect(
      response.body.entries.map(
        (row: { author: { userId: string } }) => row.author.userId,
      ),
    ).toEqual([organizerId, memberId]);
    expect(
      response.body.entries.every(
        (row: { author: { displayName: string } }) =>
          typeof row.author.displayName === 'string' &&
          row.author.displayName.length > 0,
      ),
    ).toBe(true);

    // Уточнение 06.12.2026: в Альманахе одно итоговое фото — обложка.
    // Фото записей в выдачу не попадают, поля `photos` у строк больше нет.
    expect(
      response.body.entries.every(
        (row: Record<string, unknown>) => !('photos' in row),
      ),
    ).toBe(true);
  });

  it('снятая пометка убирает запись из альманаха', async () => {
    const created = entry({
      body: 'Сначала можно, потом нельзя.',
      createdAt: '2026-11-16T05:00:00.000Z',
      updatedAt: '2026-11-16T05:00:00.000Z',
      sharedWithTrip: true,
    });
    await syncOn(almanacTripId, organizerToken, [created]).expect(200);

    const before = await almanac(organizerToken).expect(200);
    expect(
      before.body.entries.some((row: { id: string }) => row.id === created.id),
    ).toBe(true);

    const unmarked = {
      ...created,
      sharedWithTrip: false,
      updatedAt: '2026-11-16T05:05:00.000Z',
    };
    await syncOn(almanacTripId, organizerToken, [unmarked]).expect(200);

    const after = await almanac(organizerToken).expect(200);
    expect(
      after.body.entries.some((row: { id: string }) => row.id === created.id),
    ).toBe(false);
  });

  it('старый клиент без поля пометку не переключает', async () => {
    const created = entry({
      body: 'Запись, которой в альманах не надо.',
      createdAt: '2026-11-16T06:00:00.000Z',
      updatedAt: '2026-11-16T06:00:00.000Z',
      sharedWithTrip: false,
    });
    await syncOn(almanacTripId, organizerToken, [created]).expect(200);

    // Устройство с прежней версией приложения: поля согласия в записи нет,
    // текст поправлен. Пометка должна остаться снятой, а не вернуться.
    const editedByOldClient = {
      id: created.id,
      body: 'Текст поправлен на старом устройстве.',
      createdAt: created.createdAt,
      updatedAt: '2026-11-16T06:05:00.000Z',
    };
    const saved = await syncOn(almanacTripId, organizerToken, [
      editedByOldClient,
    ]).expect(200);

    expect(
      saved.body.entries.find(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toMatchObject({
      body: 'Текст поправлен на старом устройстве.',
      sharedWithTrip: false,
    });

    const response = await almanac(organizerToken).expect(200);
    expect(
      response.body.entries.some(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toBe(false);
  });

  it('гость завершённого похода видит альманах, но не дневник', async () => {
    const response = await almanac(strangerToken).expect(200);

    expect(response.body.tripId).toBe(String(almanacTripId));
    // С 12.12.2026 гость видит **только снимок**: живые строки и черновики
    // ему не отдаются вовсе, а снимка до сборки ещё нет.
    expect(response.body.entries).toEqual([]);
    expect(response.body.snapshot).toBeNull();
    expect(response.body.canBuild).toBe(false);

    // Дневник остаётся личным: гость его по-прежнему не читает.
    await call('get', `/api/trips/${almanacTripId}/diary`, strangerToken).expect(
      403,
    );
  });

  it('вкладку «Альманах» больше нет: гость видит только «Гостевую»', async () => {
    const completed = await call(
      'get',
      `/api/trips/${almanacTripId}/tabs`,
      strangerToken,
    ).expect(200);
    // С 22.11.2026 альманах — секция «Гостевой», отдельной вкладки нет.
    expect(completed.body.tabs.map((tab: { code: string }) => tab.code)).toEqual(
      ['guest'],
    );

    // И у участника завершённого похода списка вкладок без «almanac».
    const participant = await call(
      'get',
      `/api/trips/${almanacTripId}/tabs`,
      memberToken,
    ).expect(200);
    expect(
      participant.body.tabs.map((tab: { code: string }) => tab.code),
    ).not.toContain('almanac');

    // А до завершения вкладки нет — собирать ещё нечего.
    const running = await call(
      'get',
      `/api/trips/${tripId}/tabs`,
      strangerToken,
    ).expect(200);
    expect(running.body.tabs.map((tab: { code: string }) => tab.code)).toEqual([
      'guest',
    ]);
  });

  it('воспоминание встаёт в выбранный слот и правится без смены места', async () => {
    const created = await createMemory(
      organizerToken,
      { placement: 'day', dayIndex: 2 },
      'Второй день: ветер и озеро.',
    ).expect(200);

    const memory = created.body.entries.find(
      (row: { kind: string; placement: string | null; dayIndex: number | null }) =>
        row.kind === 'memory' && row.placement === 'day' && row.dayIndex === 2,
    );

    expect(memory).toMatchObject({
      body: 'Второй день: ветер и озеро.',
      canEdit: true,
    });

    // На день — одна запись: повтор в тот же слот отвергается словами.
    const duplicate = await createMemory(
      organizerToken,
      { placement: 'day', dayIndex: 2 },
      'Ещё одно воспоминание того же дня.',
    ).expect(409);
    expect(duplicate.body.message).toContain('уже есть');

    const edited = await editMemory(
      organizerToken,
      memory.id,
      'Второй день: дописал вечер.',
    ).expect(200);

    const after = edited.body.entries.find(
      (row: { id: string }) => row.id === memory.id,
    );
    expect(after).toMatchObject({
      body: 'Второй день: дописал вечер.',
      placement: 'day',
      dayIndex: 2,
    });
  });

  it('фото воспоминания: автор грузит, чужой — 403, одиннадцатое — 400', async () => {
    const created = await createMemory(
      memberToken,
      { placement: 'day', dayIndex: 5 },
      'Пятый день: фото у озера.',
    ).expect(200);
    const memory = created.body.entries.find(
      (row: { kind: string; placement: string | null; dayIndex: number | null }) =>
        row.kind === 'memory' && row.placement === 'day' && row.dayIndex === 5,
    );

    const photoId = randomUUID();
    const uploaded = await uploadMemoryPhoto(
      memberToken,
      memory.id,
      photoId,
      await makeJpeg(),
    ).expect(200);

    expect(uploaded.body).toMatchObject({ id: photoId, position: 0 });
    expect(uploaded.body.url).toMatch(
      new RegExp(
        `^/api/uploads/photos/almanac/${almanacTripId}/${memory.id}/${photoId}\\.webp$`,
      ),
    );

    // Файл отдаётся статикой и действительно картинка.
    const file = await request(app.getHttpServer())
      .get(uploaded.body.url as string)
      .expect(200);
    expect(file.headers['content-type']).toContain('image/webp');

    // В выдаче альманаха фото есть у воспоминания и нет у дневниковой строки.
    const almanacResponse = await almanac(memberToken).expect(200);
    const withPhotos = almanacResponse.body.entries.find(
      (row: { id: string }) => row.id === memory.id,
    );
    expect(withPhotos.photos).toHaveLength(1);
    expect(withPhotos.photos[0]).toMatchObject({ id: photoId, position: 0 });
    expect(
      almanacResponse.body.entries
        .filter((row: { kind: string }) => row.kind === 'diary')
        .every((row: Record<string, unknown>) => !('photos' in row)),
    ).toBe(true);

    // Чужое воспоминание: фото добавляет только автор.
    await uploadMemoryPhoto(
      organizerToken,
      memory.id,
      randomUUID(),
      await makeJpeg(),
    ).expect(403);

    // Лимит человека на поход: 10 строк в таблице — одиннадцатая 400.
    const limitMemory = (
      await createMemory(
        organizerToken,
        { placement: 'day', dayIndex: 30 },
        'Тридцатый день: проверяем лимит.',
      ).expect(200)
    ).body.entries.find(
      (row: { kind: string; placement: string | null; dayIndex: number | null }) =>
        row.kind === 'memory' && row.placement === 'day' && row.dayIndex === 30,
    );

    for (let slot = 0; slot < 10; slot += 1) {
      await dataSource.query(
        `INSERT INTO trip_almanac_photos
           (id, trip_id, entry_id, user_id, url, position)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          almanacTripId,
          limitMemory.id,
          organizerId,
          `/api/uploads/photos/almanac/${almanacTripId}/${limitMemory.id}/fake-${slot}.webp`,
          slot,
        ],
      );
    }

    const eleventh = await uploadMemoryPhoto(
      organizerToken,
      limitMemory.id,
      randomUUID(),
      await makeJpeg(),
    ).expect(400);

    expect(eleventh.body.message).toBe(
      'Пока у нас ограничение сервера 10 изображений на поход. ' +
        'В этом походе больше добавить нельзя',
    );

    // Уборка: удалённое воспоминание уносит и файл.
    await deleteMemory(organizerToken, memory.id).expect(200);
    await request(app.getHttpServer())
      .get(uploaded.body.url as string)
      .expect(404);
  });

  it('удаляет строки только организатор, и слот освобождается', async () => {
    const created = await createMemory(
      organizerToken,
      { placement: 'after' },
      'Спасибо всем — было здорово.',
    ).expect(200);
    const memory = created.body.entries.find(
      (row: { kind: string; placement: string | null }) =>
        row.kind === 'memory' && row.placement === 'after',
    );

    // Участник строку удалить не может — даже свою.
    const own = await createMemory(
      memberToken,
      { placement: 'before' },
      'До похода собирались у Анны.',
    ).expect(200);
    const ownMemory = own.body.entries.find(
      (row: { kind: string; placement: string | null }) =>
        row.kind === 'memory' && row.placement === 'before',
    );
    await deleteMemory(memberToken, ownMemory.id).expect(403);

    // Организатор удаляет воспоминание участника.
    await deleteMemory(organizerToken, ownMemory.id).expect(200);
    const afterDelete = await almanac(organizerToken).expect(200);
    expect(
      afterDelete.body.entries.some(
        (row: { id: string }) => row.id === ownMemory.id,
      ),
    ).toBe(false);

    // Слот свободен — участник может написать заново.
    await createMemory(memberToken, { placement: 'before' }, 'Написал заново.').expect(
      200,
    );

    await deleteMemory(organizerToken, memory.id).expect(200);
  });

  it('удаление дневниковой строки снимает пометку, а не стирает дневник', async () => {
    const created = entry({
      body: 'Строка, которую организатор уберёт.',
      createdAt: '2026-11-16T07:00:00.000Z',
      updatedAt: '2026-11-16T07:00:00.000Z',
      sharedWithTrip: true,
    });
    await syncOn(almanacTripId, organizerToken, [created]).expect(200);

    await deleteMemory(organizerToken, created.id as string).expect(200);

    const after = await almanac(organizerToken).expect(200);
    expect(
      after.body.entries.some((row: { id: string }) => row.id === created.id),
    ).toBe(false);

    // Текст остался в личном дневнике, снята только пометка.
    const diary = await call(
      'get',
      `/api/trips/${almanacTripId}/diary`,
      organizerToken,
    ).expect(200);
    expect(
      diary.body.entries.find((row: { id: string }) => row.id === created.id),
    ).toMatchObject({ body: 'Строка, которую организатор уберёт.', sharedWithTrip: false });
  });

  it('после возвращения дневник не пополняется', async () => {
    const now = new Date().toISOString();
    const fresh = entry({ body: 'Запись после возвращения.', createdAt: now, updatedAt: now });

    const response = await syncOn(almanacTripId, organizerToken, [fresh]).expect(400);
    expect(response.body.message).toContain('воспоминание');

    // Полевая запись, написанная до завершения, доезжает и после него
    // (офлайн-очередь из похода).
    const field = entry({
      body: 'Полевая запись из похода.',
      createdAt: '2026-11-16T08:00:00.000Z',
      updatedAt: '2026-11-16T08:00:00.000Z',
    });
    await syncOn(almanacTripId, organizerToken, [field]).expect(200);
  });

  it('о правке альманаха приходит одна карточка, вторая её обновляет', async () => {
    // Свежий участник: у него карточки ещё нет, иначе дедупликация
    // не отличима от «карточка уже лежала».
    const fresh = await login(`diary-e2e-card-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')`,
      [almanacTripId, fresh.id],
    );

    await createMemory(organizerToken, { placement: 'day', dayIndex: 4 }, 'День четвёртый.').expect(
      200,
    );
    expect(await almanacCards(fresh.id)).toBe(1);

    // Вторая редакция — ключ `almanac:<поход>` тот же: карточка обновляется,
    // второй не появляется.
    await createMemory(organizerToken, { placement: 'day', dayIndex: 5 }, 'День пятый.').expect(
      200,
    );
    expect(await almanacCards(fresh.id)).toBe(1);
  });

  it('карточка одна на поход, кто бы ни правил альманах', async () => {
    // Правило заказчика — одна карточка на человека на поход, и оно
    // не зависит от того, кто именно правил альманах. До 24.11.2026 проверка
    // смотрела только на сообщения того же автора: двое правили по очереди,
    // и получатель копил одинаковые строки (бэклог §53).
    const third = await login(`diary-e2e-third-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')`,
      [almanacTripId, third.id],
    );

    await createMemory(
      organizerToken,
      { placement: 'day', dayIndex: 6 },
      'День шестой: организатор.',
    ).expect(200);
    expect(await almanacCards(third.id)).toBe(1);

    // Другой автор — участник. У третьего уже лежит карточка от организатора,
    // значит второй быть не должно: ключ дедупликации — поход, а не автор.
    await createMemory(
      memberToken,
      { placement: 'day', dayIndex: 6 },
      'День шестой: участник.',
    ).expect(200);

    expect(await almanacCards(third.id)).toBe(1);
  });

  it('о новой карточке альманаха приходит сигнал в поток переписки', async () => {
    // §14.4 п.2: личного сообщения «Альманах похода обновлён» больше нет,
    // есть только карточка `notifications`, поэтому и кадр один — сигнал
    // `notifications` («перечитай панель»), без DTO и без `message`.
    const watcher = await login(`diary-e2e-sse-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')`,
      [almanacTripId, watcher.id],
    );

    const events = app.get(ConversationEventsService);
    const watcherFrames: ConversationEvent[] = [];
    const organizerFrames: ConversationEvent[] = [];
    const subscriptions = [
      events.stream(watcher.id).subscribe((event) => watcherFrames.push(event)),
      events.stream(organizerId).subscribe((event) => organizerFrames.push(event)),
    ];

    try {
      await createMemory(
        organizerToken,
        { placement: 'day', dayIndex: 14 },
        'День четырнадцатый: проверка кадра.',
      ).expect(200);
    } finally {
      for (const subscription of subscriptions) subscription.unsubscribe();
    }

    expect(watcherFrames).toHaveLength(1);
    expect(watcherFrames[0]).toMatchObject({
      kind: 'notifications',
      conversationId: '',
      actorId: '',
    });
    expect(watcherFrames[0]?.at).toEqual(expect.any(String));

    // Автору карточки нет — сигнала ему тоже: он и так знает, что правил.
    expect(organizerFrames).toHaveLength(0);

    // Карточка лежит в базе и адресована наблюдателю.
    const cards = (await dataSource.query(
      `SELECT "title" FROM "notifications"
        WHERE "recipient_user_id" = $1 AND "trip_id" = $2
          AND "kind" = 'almanac_changed' AND "archived_at" IS NULL`,
      [watcher.id, almanacTripId],
    )) as Array<{ title: string }>;
    expect(cards).toHaveLength(1);
  });

  it('параллельные правки оставляют одну карточку альманаха', async () => {
    // Дедупликацию держит уникальный индекс `(recipient_user_id, dedup_key)`
    // и `ON CONFLICT DO UPDATE`: замок и проверка «уже лежит» ушли вместе
    // с личным сообщением (24.11.2026). Раньше 40 параллельных `PUT`
    // оставляли 8 строк в диалоге.
    const parallel = await login(`diary-e2e-parallel-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')`,
      [almanacTripId, parallel.id],
    );

    const days = [8, 9, 10, 11, 12, 13];
    await Promise.all(
      days.map((day) =>
        createMemory(
          organizerToken,
          { placement: 'day', dayIndex: day },
          `День ${day}: параллельная правка.`,
        ).expect(200),
      ),
    );

    const cards = (await dataSource.query(
      `SELECT "id" FROM "notifications"
        WHERE "recipient_user_id" = $1 AND "trip_id" = $2
          AND "kind" = 'almanac_changed' AND "archived_at" IS NULL`,
      [parallel.id, almanacTripId],
    )) as Array<{ id: string }>;

    expect(cards).toHaveLength(1);
  });

  /**
   * Раскрытый альманах снимает свои карточки (11.12.2026).
   *
   * Владелец: человеку, который смотрит раскрытую секцию «Альманах»,
   * карточки «создан»/«изменён» не нужны — он видит текст своими глазами.
   * Снятие идёт тем же `dismiss-section`, что и у «Трансфера»; для
   * «Гостевой» раздел называется `guest`.
   */
  it('в раскрытом альманахе карточки снимаются: dismiss-section guest', async () => {
    const viewer = await login(`diary-e2e-almanac-open-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')`,
      [almanacTripId, viewer.id],
    );

    await createMemory(
      organizerToken,
      { placement: 'day', dayIndex: 21 },
      'День двадцать первый: карточка для смотрящего.',
    ).expect(200);
    expect(await almanacCards(viewer.id)).toBe(1);

    const dismissed = await call(
      'post',
      '/api/notifications/dismiss-section',
      viewer.token,
      { tripId: almanacTripId, tab: 'guest' },
    ).expect(200);

    expect((dismissed.body as { removed: number }).removed).toBeGreaterThan(0);
    expect(await almanacCards(viewer.id)).toBe(0);
  });

  /**
   * Воспоминание пишет любой участник, кроме `declined` (11.12.2026).
   *
   * Сервер так считал и раньше (`canWrite = participant && status !==
   * 'declined'`, `assertParticipant`), но это не было закреплено: «помогаю,
   * но не иду» и «пока не решил» — участники похода, их воспоминание такое
   * же воспоминание. Отказник и посторонний получают 403.
   */
  it('воспоминание пишут maybe и helping, а declined и посторонний — нет', async () => {
    const maybe = await login(`diary-e2e-maybe-${Date.now()}@example.com`);
    const helping = await login(`diary-e2e-helping-${Date.now()}@example.com`);
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'maybe'), ($1, $3, 'helping')`,
      [almanacTripId, maybe.id, helping.id],
    );

    const fromMaybe = await createMemory(
      maybe.token,
      { placement: 'before' },
      'Готовился, но не дошёл — всё равно вспоминаю.',
    ).expect(200);
    expect(
      fromMaybe.body.entries.some(
        (row: { author: { userId: string } }) => row.author.userId === maybe.id,
      ),
    ).toBe(true);

    await createMemory(
      helping.token,
      { placement: 'after' },
      'Помогал собирать — спасибо всем.',
    ).expect(200);

    // Отказавшийся — уже не участник; посторонний поход только видит.
    await createMemory(declinedToken, { placement: 'after' }, 'Мимо.').expect(403);
    await createMemory(strangerToken, { placement: 'after' }, 'Мимо.').expect(403);

    // Права в ответе говорят то же самое: у maybe и helping `canWrite`.
    expect((await almanac(maybe.token).expect(200)).body.canWrite).toBe(true);
    expect((await almanac(helping.token).expect(200)).body.canWrite).toBe(true);
    expect((await almanac(declinedToken).expect(200)).body.canWrite).toBe(false);
  });

  // ─────────────────── снимок альманаха и «впечатления» ───────────────────

  it('собирать снимок может только автор похода', async () => {
    await buildAlmanac(memberToken).expect(403);
    await buildAlmanac(strangerToken).expect(403);
    // До завершения похода собирать нечего — 409, как и у чтения альманаха.
    await call(
      'post',
      `/api/trips/${tripId}/almanac/build`,
      organizerToken,
    ).expect(409);
  });

  it('снимок не меняется от правки участника, пока автор не пересоберёт', async () => {
    const created = await createMemory(
      memberToken,
      { placement: 'day', dayIndex: 41 },
      'Сорок первый день: до сборки.',
    ).expect(200);
    const memory = created.body.entries.find(
      (row: { kind: string; placement: string | null; dayIndex: number | null }) =>
        row.kind === 'memory' && row.placement === 'day' && row.dayIndex === 41,
    );

    const built = await buildAlmanac(organizerToken).expect(200);
    expect(built.body.snapshot).not.toBeNull();
    expect(
      built.body.snapshot.items.find(
        (item: { sourceId: string }) => item.sourceId === memory.id,
      )?.body,
    ).toBe('Сорок первый день: до сборки.');

    await editMemory(
      memberToken,
      memory.id,
      'Сорок первый день: после сборки.',
    ).expect(200);

    // Гость читает снимок — там прежний текст.
    const guest = await almanac(strangerToken).expect(200);
    expect(guest.body.entries).toEqual([]);
    expect(
      guest.body.snapshot.items.find(
        (item: { sourceId: string }) => item.sourceId === memory.id,
      )?.body,
    ).toBe('Сорок первый день: до сборки.');

    // У участника живой список — уже новый текст: править можно когда угодно.
    const live = await almanac(memberToken).expect(200);
    expect(
      live.body.entries.find((row: { id: string }) => row.id === memory.id)?.body,
    ).toBe('Сорок первый день: после сборки.');

    // Пересборка забирает правку в снимок.
    const rebuilt = await buildAlmanac(organizerToken).expect(200);
    expect(
      rebuilt.body.snapshot.items.find(
        (item: { sourceId: string }) => item.sourceId === memory.id,
      )?.body,
    ).toBe('Сорок первый день: после сборки.');
  });

  it('пересборка без правок идемпотентна', async () => {
    const first = await buildAlmanac(organizerToken).expect(200);
    const second = await buildAlmanac(organizerToken).expect(200);

    expect(second.body.snapshot.items).toEqual(first.body.snapshot.items);
    expect(second.body.snapshot.builtAt >= first.body.snapshot.builtAt).toBe(
      true,
    );
  });

  it('впечатления: одно на человека, в конец снимка и только после пересборки', async () => {
    const saved = await saveImpression(
      memberToken,
      'Спасибо всем за поход!',
    ).expect(200);

    expect(saved.body.canWrite).toBe(true);
    expect(saved.body.mine.body).toBe('Спасибо всем за поход!');
    // Снимок уже собран, но впечатления в нём ещё нет.
    expect(saved.body.mine.inSnapshot).toBe(false);
    expect(saved.body.snapshotBuiltAt).not.toBeNull();

    // Гость не пишет впечатлений и своих не имеет.
    const guest = await impressions(strangerToken).expect(200);
    expect(guest.body.canWrite).toBe(false);
    expect(guest.body.mine).toBeNull();

    const beforeBuild = await almanac(strangerToken).expect(200);
    expect(
      beforeBuild.body.snapshot.items.some(
        (item: { kind: string; body: string }) =>
          item.kind === 'impression' && item.body === 'Спасибо всем за поход!',
      ),
    ).toBe(false);

    const built = await buildAlmanac(organizerToken).expect(200);
    const items = built.body.snapshot.items as Array<{
      kind: string;
      body: string;
    }>;

    // Впечатление — в конце: после всех дневников и воспоминаний.
    expect(items.at(-1)).toMatchObject({
      kind: 'impression',
      body: 'Спасибо всем за поход!',
    });
    const lastAuthored = items.reduce(
      (last, item, index) => (item.kind === 'impression' ? last : index),
      -1,
    );
    expect(
      items.findIndex((item) => item.kind === 'impression'),
    ).toBeGreaterThan(lastAuthored);

    // После пересборки впечатление честно «в альманахе».
    expect((await impressions(memberToken).expect(200)).body.mine.inSnapshot).toBe(
      true,
    );

    // Правка впечатления снимок не меняет — снова до пересборки.
    await saveImpression(memberToken, 'Спасибо всем! Уже дома.').expect(200);
    const guestAfter = await almanac(strangerToken).expect(200);
    expect(guestAfter.body.snapshot.items.at(-1).body).toBe(
      'Спасибо всем за поход!',
    );
  });

  it('впечатление пишет только участник: гость и отказник — 403', async () => {
    await saveImpression(strangerToken, 'Мимо.').expect(403);
    await saveImpression(declinedToken, 'Мимо.').expect(403);

    // Автор похода пишет итоги, даже если строки в составе нет.
    const saved = await saveImpression(organizerToken, 'Итоги похода.').expect(
      200,
    );
    expect(saved.body.canManage).toBe(true);
    expect(saved.body.mine.body).toBe('Итоги похода.');

    // Пустое впечатление — 400 словами, как у воспоминания.
    const empty = await saveImpression(memberToken, '   ').expect(400);
    expect(empty.body.message).toContain('пустым');
  });
});

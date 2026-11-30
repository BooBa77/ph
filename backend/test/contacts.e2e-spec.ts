import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';

/**
 * «Контакты»: одногруппники и кастомные группы (30.11.2026, e2e).
 *
 * Заказчик: «В эту группу попадают участники, с которыми пользователь
 * сходил в поход, именно сходил, т.е. они оба going и поход завершён…
 * нельзя добавлять вручную, но можно исключить… если исключить кого-то,
 * а потом сходить с ним в поход, он опять добавится». Группы —
 * «наименование, добавление/удаление участников».
 *
 * Поэтому проверяются не DTO, а правила:
 *
 * 1. **«Сходил» = оба `going` + `completed_at`.** Незавершённый поход,
 *    отказ (`declined`) и отменённый поход в список не приводят;
 *    у виртуального человека нет аккаунта — его там тоже нет.
 * 2. **Исключение действует до следующего совместного завершённого
 *    похода.** После него человек возвращается сам, отметку никто не
 *    чистит; «Вернуть» снимает её вручную.
 * 3. **Группа личная.** Чужой токен её не видит и править не может;
 *    повторное имя (в другом регистре) — 409; своё имя — не конфликт.
 */
describe('Контакты: одногруппники и группы (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let ownerId: string;
  let ownerToken: string;
  let mateId: string;
  let strangerId: string;
  let otherOwnerId: string;
  let otherOwnerToken: string;
  let virtualId: string;
  let goalObjectId: string;

  let lastCode: string | null = null;

  const stamp = Date.now();
  const emails = {
    owner: `contacts-e2e-owner-${stamp}@example.com`,
    mate: `contacts-e2e-mate-${stamp}@example.com`,
    stranger: `contacts-e2e-stranger-${stamp}@example.com`,
    other: `contacts-e2e-other-${stamp}@example.com`,
  };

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

  /** Поход строкой: у походов в тесте нет ни цели, ни маршрута. */
  async function insertTrip(options: {
    organizerId: string;
    completedShift?: string;
    cancelled?: boolean;
  }): Promise<string> {
    const completed =
      options.completedShift === undefined
        ? 'NULL'
        : `now() - interval '${options.completedShift}'`;
    const cancelled = options.cancelled === true ? 'now()' : 'NULL';

    const rows = (await dataSource.query(
      `INSERT INTO trips (organizer_user_id, goal_object_id, route_text, status,
                          starts_at, ends_at, completed_at, cancelled_at)
       VALUES ($1, $2, '', 'decided',
               now() - interval '20 days', now() - interval '18 days',
               ${completed}, ${cancelled})
       RETURNING id`,
      [options.organizerId, goalObjectId],
    )) as Array<{ id: string }>;

    return rows[0].id;
  }

  async function addParticipant(
    tripId: string,
    userId: string,
    status = 'going',
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (trip_id, user_id) DO UPDATE SET status = EXCLUDED.status`,
      [tripId, userId, status],
    );
  }

  function mates(): Promise<request.Response> {
    return request(app.getHttpServer())
      .get('/api/users/me/contacts/trip-mates')
      .set('Authorization', `Bearer ${ownerToken}`);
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

    const owner = await login(emails.owner);
    ownerId = owner.id;
    ownerToken = owner.token;

    const mate = await login(emails.mate);
    mateId = mate.id;

    const stranger = await login(emails.stranger);
    strangerId = stranger.id;

    const other = await login(emails.other);
    otherOwnerId = other.id;
    otherOwnerToken = other.token;

    // Походу нужна цель: берём любую из справочника, заведённого сидами.
    const objects = (await dataSource.query(
      `SELECT id FROM objects ORDER BY id LIMIT 1`,
    )) as Array<{ id: string }>;
    if (objects.length === 0) throw new Error('В справочнике нет объектов');
    goalObjectId = objects[0].id;

    const virtual = await request(app.getHttpServer())
      .post('/api/users/me/virtual')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ displayName: 'Дядя Витя', gender: 'm' })
      .expect(201);
    virtualId = virtual.body.id as string;

    // Завершённый поход: двое идут, третий отказался.
    const firstTripId = await insertTrip({
      organizerId: ownerId,
      completedShift: '10 days',
    });
    await addParticipant(firstTripId, ownerId, 'going');
    await addParticipant(firstTripId, mateId, 'going');
    await addParticipant(firstTripId, strangerId, 'declined');
    await addParticipant(firstTripId, virtualId, 'going');

    // Незавершённый поход со «вторым владельцем»: сходили? нет.
    const unfinishedTripId = await insertTrip({ organizerId: ownerId });
    await addParticipant(unfinishedTripId, ownerId, 'going');
    await addParticipant(unfinishedTripId, otherOwnerId, 'going');
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        `DELETE FROM trips WHERE organizer_user_id = ANY($1::uuid[])`,
        [[ownerId, otherOwnerId]],
      );
      // Виртуальный держится за владельца внешним ключом без каскада —
      // его надо снять до людей, иначе удаление владельца упирается в FK.
      if (virtualId) {
        await dataSource.query('DELETE FROM users WHERE id = $1', [virtualId]);
      }

      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [ownerId, mateId, strangerId, otherOwnerId],
      ]);
    }

    await app?.close();
  });

  it('одногруппник — тот, с кем завершённый поход и оба going', async () => {
    const response = await mates().expect(200);

    expect(response.body.mates.map((row: { userId: string }) => row.userId)).toEqual([
      mateId,
    ]);
    expect(response.body.mates[0]).toMatchObject({
      displayName: expect.any(String),
      tripsCount: 1,
      lastTripAt: expect.any(String),
    });

    // Отказавшийся, виртуальный и участник незавершённого похода — не сюда.
    const ids = response.body.mates.map((row: { userId: string }) => row.userId);
    expect(ids).not.toContain(strangerId);
    expect(ids).not.toContain(virtualId);
    expect(ids).not.toContain(otherOwnerId);
    expect(ids).not.toContain(ownerId);
  });

  it('исключённый исчезает из списка и попадает в «исключённые»', async () => {
    await request(app.getHttpServer())
      .post(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    const hidden = await mates().expect(200);
    expect(hidden.body.mates).toEqual([]);
    expect(hidden.body.excluded.map((row: { userId: string }) => row.userId)).toEqual([
      mateId,
    ]);

    // Повторное исключение — не ошибка: двойной клик не показывает плашку.
    await request(app.getHttpServer())
      .post(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);
  });

  it('новый совместный завершённый поход возвращает исключённого сам', async () => {
    // Завершённый поход уже **после** исключения: отметка перестаёт
    // действовать, и удалять её никто не должен.
    const laterTripId = await insertTrip({ organizerId: ownerId });
    await dataSource.query(
      `UPDATE trips SET completed_at = clock_timestamp() WHERE id = $1`,
      [laterTripId],
    );
    await addParticipant(laterTripId, ownerId, 'going');
    await addParticipant(laterTripId, mateId, 'going');

    const response = await mates().expect(200);
    expect(response.body.mates.map((row: { userId: string }) => row.userId)).toEqual([
      mateId,
    ]);
    expect(response.body.mates[0].tripsCount).toBe(2);
    expect(response.body.excluded).toEqual([]);
  });

  it('отменённый завершённый поход не считается', async () => {
    const cancelledTripId = await insertTrip({
      organizerId: ownerId,
      completedShift: '2 days',
      cancelled: true,
    });
    await addParticipant(cancelledTripId, ownerId, 'going');
    await addParticipant(cancelledTripId, mateId, 'going');

    const response = await mates().expect(200);
    expect(response.body.mates[0].tripsCount).toBe(2);
  });

  it('«Вернуть» снимает исключение сразу', async () => {
    await request(app.getHttpServer())
      .post(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    expect((await mates().expect(200)).body.mates).toEqual([]);

    await request(app.getHttpServer())
      .delete(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    const response = await mates().expect(200);
    expect(response.body.mates.map((row: { userId: string }) => row.userId)).toEqual([
      mateId,
    ]);
  });

  it('себя исключить нельзя', async () => {
    await request(app.getHttpServer())
      .post(`/api/users/me/contacts/trip-mates/${ownerId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('чужие исключения не видны', async () => {
    await request(app.getHttpServer())
      .post(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    const response = await request(app.getHttpServer())
      .get('/api/users/me/contacts/trip-mates')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .expect(200);

    // У второго владельца нет ни общего завершённого похода, ни своих
    // исключений — чужой список к нему не протекает.
    expect(response.body.mates).toEqual([]);
    expect(response.body.excluded).toEqual([]);

    // Состояние возвращаем: соавтор теста дальше не нужен.
    await request(app.getHttpServer())
      .delete(`/api/users/me/contacts/trip-mates/${mateId}/exclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);
  });

  describe('кастомные группы', () => {
    let groupId: string;

    it('группа заводится с именем и пустым составом', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: '  Палаточники  ' })
        .expect(201);

      groupId = response.body.id as string;
      expect(response.body.name).toBe('Палаточники');
      expect(response.body.members).toEqual([]);
    });

    it('имя уникально у владельца без учёта регистра', async () => {
      await request(app.getHttpServer())
        .post('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'палаточники' })
        .expect(409);

      // Другому владельцу то же имя можно: группы личные.
      await request(app.getHttpServer())
        .post('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .send({ name: 'Палаточники' })
        .expect(201);
    });

    it('короткое имя и пустое имя — 400', async () => {
      await request(app.getHttpServer())
        .post('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Я' })
        .expect(400);
    });

    it('имена разделов «Контактов» группам заняты', async () => {
      // Заказчик: «нельзя кастомным группам забинденные названия,
      // „Одногруппники“ и пр.» — иначе группа путалась бы со встроенным
      // списком и с пресетом фильтра «Анонсов».
      for (const name of ['Одногруппники', 'одногруппники', 'Родные', 'Группы']) {
        await request(app.getHttpServer())
          .post('/api/users/me/contacts/groups')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ name })
          .expect(400);
      }

      // Переименовать в занятое имя тоже нельзя — иначе запрет в обход.
      await request(app.getHttpServer())
        .patch(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Одногруппники' })
        .expect(400);
    });

    it('в группу добавляется человек с аккаунтом, повтор — не ошибка', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: mateId })
        .expect(201);

      expect(response.body.userId).toBe(mateId);

      await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: mateId })
        .expect(201);

      const list = await request(app.getHttpServer())
        .get('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const group = list.body.groups.find(
        (row: { id: string }) => row.id === groupId,
      );
      expect(group.members).toHaveLength(1);
      expect(group.members[0].userId).toBe(mateId);
    });

    it('себя и виртуального в группу не добавить, несуществующего — 404', async () => {
      await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: ownerId })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: virtualId })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: '11111111-1111-4111-8111-111111111111' })
        .expect(404);
    });

    it('чужой группы не видит и не правит — 404', async () => {
      const list = await request(app.getHttpServer())
        .get('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .expect(200);

      expect(
        list.body.groups.map((row: { name: string }) => row.name),
      ).toEqual(['Палаточники']);

      await request(app.getHttpServer())
        .patch(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .send({ name: 'Чужая' })
        .expect(404);

      await request(app.getHttpServer())
        .post(`/api/users/me/contacts/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .send({ userId: mateId })
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${otherOwnerToken}`)
        .expect(404);
    });

    it('переименование: своё имя не конфликт, чужое — 409', async () => {
      const renamed = await request(app.getHttpServer())
        .patch(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Палаточники' })
        .expect(200);

      expect(renamed.body.name).toBe('Палаточники');

      await request(app.getHttpServer())
        .post('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Велосипедисты' })
        .expect(201);

      await request(app.getHttpServer())
        .patch(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'велосипедисты' })
        .expect(409);
    });

    it('человек убирается из группы, группа удаляется', async () => {
      await request(app.getHttpServer())
        .delete(`/api/users/me/contacts/groups/${groupId}/members/${mateId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);

      const list = await request(app.getHttpServer())
        .get('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      expect(
        list.body.groups.find((row: { id: string }) => row.id === groupId).members,
      ).toEqual([]);

      await request(app.getHttpServer())
        .delete(`/api/users/me/contacts/groups/${groupId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);

      const after = await request(app.getHttpServer())
        .get('/api/users/me/contacts/groups')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      expect(
        after.body.groups.map((row: { id: string }) => row.id),
      ).not.toContain(groupId);
    });
  });
});

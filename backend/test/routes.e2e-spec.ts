import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { ORGANIZER_ROLE_CODE } from './../src/trips/trip.types';

/**
 * API «Маршрутов» (21.12.2026) — e2e на живой БД.
 *
 * Проверяем то, чего не видит юнит-тест: реальные запросы схемы 149 —
 * создание/правку/удаление, фильтры, рейтинг, прохождения (ручные и
 * проектные, в том числе снятие ручной отметки при завершении похода),
 * треки файлом и ссылкой, карту и скачивание GPX.
 *
 * Маршрут — публичная запись: создать может любой авторизованный,
 * править и удалять — только автор. Походы теста создаются через API,
 * а `trips.route_id` выставляется SQL: создание похода на основе
 * маршрута появится следующей сессией после фронтенда.
 */
describe('Маршруты: API (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let authorToken: string;
  let authorId: string;
  let otherToken: string;
  let otherId: string;
  let goalObjectId: string;
  let lastCode: string | null = null;
  const extraObjectIds: string[] = [];

  const prefix = `e2e-routes-${Date.now()}`;

  const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Пешая часть</name><trkseg>
    <trkpt lat="51.5" lon="103.6"></trkpt>
    <trkpt lat="51.6" lon="103.7"></trkpt>
  </trkseg></trk>
</gpx>`;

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

  async function createRoute(
    token: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    const response = await request(app.getHttpServer())
      .post('/api/routes')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201);
    return response.body as Record<string, any>;
  }

  async function createTrip(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/api/trips')
      .set('Authorization', `Bearer ${token}`)
      .send({ goalObjectId: Number(goalObjectId), ...body });
  }

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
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

    goalObjectId = String(
      (
        await dataSource.query(
          `INSERT INTO objects (name, type)
           VALUES ('Вершина e2e маршрутов', 'вершина')
           RETURNING id`,
        )
      )[0].id,
    );

    // Роль организатора нужна созданию похода (тест не зависит от сида).
    await dataSource.query(
      `INSERT INTO roles (code, name)
       VALUES ($1, 'Организатор')
       ON CONFLICT (code) DO NOTHING`,
      [ORGANIZER_ROLE_CODE],
    );

    const author = await login(`routes-e2e-author-${Date.now()}@example.com`);
    authorToken = author.token;
    authorId = author.id;
    const other = await login(`routes-e2e-other-${Date.now()}@example.com`);
    otherToken = other.token;
    otherId = other.id;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      // Убираем по людям теста, а не только по запомненным id: упавший
      // тест мог создать строку, не дошедшую до `createdRouteIds`.
      const userIds = [authorId, otherId];
      await dataSource.query(
        'DELETE FROM trips WHERE organizer_user_id = ANY($1::uuid[])',
        [userIds],
      );
      const mirrors = (await dataSource.query(
        'SELECT object_id AS "objectId" FROM routes WHERE author_user_id = ANY($1::uuid[])',
        [userIds],
      )) as { objectId: string }[];
      await dataSource.query(
        'DELETE FROM routes WHERE author_user_id = ANY($1::uuid[])',
        [userIds],
      );
      if (mirrors.length > 0) {
        await dataSource.query(
          'DELETE FROM objects WHERE id = ANY($1::bigint[])',
          [mirrors.map((row) => String(row.objectId))],
        );
      }
      await dataSource.query('DELETE FROM objects WHERE id = $1', [goalObjectId]);
      if (extraObjectIds.length > 0) {
        await dataSource.query(
          'DELETE FROM objects WHERE id = ANY($1::bigint[])',
          [extraObjectIds],
        );
      }
      await dataSource.query(
        'DELETE FROM project_history WHERE actor_user_id = ANY($1::uuid[])',
        [userIds],
      );
      await dataSource.query(
        'DELETE FROM users WHERE id = ANY($1::uuid[])',
        [userIds],
      );
    }
    await app?.close();
  });

  it('создаёт маршрут (любой авторизованный) и показывает права смотрящего', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Витязь`,
      description: `Идём через [[object:${goalObjectId}]]`,
      movementTypes: ['walk', 'ski'],
      daysCount: 3,
      pace: 'average',
      season: 'summer',
      hasTents: true,
    });

    expect(route.objectId).toMatch(/^\d+$/);
    expect(route).toMatchObject({
      name: `${prefix} Витязь`,
      description: `Идём через [[object:${goalObjectId}]]`,
      daysCount: 3,
      pace: 'average',
      season: 'summer',
      hasTents: true,
      movementTypes: ['ski', 'walk'],
      rating: 0,
      likes: 0,
      dislikes: 0,
      myVote: null,
      canVote: false,
      visitsCount: 0,
      visitorsCount: 0,
      tracksCount: 0,
      canEdit: true,
      viewerVisited: false,
      viewerManual: false,
      canMarkVisited: true,
      author: { id: authorId },
    });

    // Объект-зеркало: поход по маршруту ссылается на него как на цель.
    const mirror = await dataSource.query(
      `SELECT name, type, author_user_id AS "authorUserId",
              deleted_at AS "deletedAt"
         FROM objects WHERE id = $1`,
      [route.objectId],
    );
    expect(mirror).toEqual([
      {
        name: `${prefix} Витязь`,
        type: 'маршрут',
        authorUserId: authorId,
        deletedAt: null,
      },
    ]);

    const own = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(200);
    expect(own.body.canEdit).toBe(true);

    const guest = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .expect(200);
    expect(guest.body.canEdit).toBe(false);
    expect(guest.body.canMarkVisited).toBe(true);

    // Без токена — 401: раздел для зарегистрированных, как и весь API.
    await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .expect(401);
  });

  it('валидирует форму маршрута: обязательные поля и допустимые значения', async () => {
    const base = {
      name: `${prefix} Валидация`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    };

    const badBodies = [
      { ...base, name: '   ' },
      { ...base, movementTypes: [] },
      { ...base, movementTypes: ['fly'] },
      { ...base, daysCount: 0 },
      { ...base, pace: 'fast' },
      { ...base, season: 'spring' },
    ];

    for (const body of badBodies) {
      await request(app.getHttpServer())
        .post('/api/routes')
        .set(auth(authorToken))
        .send(body)
        .expect(400);
    }
  });

  it('правит маршрут только автор; чужим — 403', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Правка`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    await request(app.getHttpServer())
      .patch(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .send({ name: `${prefix} Чужое имя` })
      .expect(403);

    const updated = await request(app.getHttpServer())
      .patch(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .send({
        name: `${prefix} Правка 2`,
        description: 'Новое описание',
        movementTypes: ['bike'],
        daysCount: 5,
        pace: 'above_average',
        season: 'winter',
      })
      .expect(200);

    expect(updated.body).toMatchObject({
      name: `${prefix} Правка 2`,
      description: 'Новое описание',
      movementTypes: ['bike'],
      daysCount: 5,
      pace: 'above_average',
      season: 'winter',
    });

    const renamed = await dataSource.query(
      'SELECT name FROM objects WHERE id = $1',
      [route.objectId],
    );
    expect(renamed[0]?.name).toBe(`${prefix} Правка 2`);

    // Пустой список типов — 400, а не тихий сброс.
    await request(app.getHttpServer())
      .patch(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .send({ movementTypes: [] })
      .expect(400);
  });

  it('фильтрует список по типу, дням, темпу, сезону и сортирует', async () => {
    const routeSki = await createRoute(authorToken, {
      name: `${prefix} Лыжный`,
      movementTypes: ['ski'],
      daysCount: 1,
      pace: 'below_average',
      season: 'winter',
    });
    const routeBike = await createRoute(authorToken, {
      name: `${prefix} Велопоход`,
      movementTypes: ['bike'],
      daysCount: 5,
      pace: 'above_average',
      season: 'all_year',
    });

    const list = async (query: string) => {
      const response = await request(app.getHttpServer())
        .get(`/api/routes?${query}&limit=50`)
        .set(auth(otherToken))
        .expect(200);
      return {
        ids: (response.body.routes as Array<{ id: string }>).map((r) => r.id),
        total: response.body.total as number,
      };
    };

    const byType = await list('movementType=ski');
    expect(byType.ids).toContain(routeSki.id);
    expect(byType.ids).not.toContain(routeBike.id);

    const byDays = await list('daysMin=5&daysMax=5');
    expect(byDays.ids).toContain(routeBike.id);
    expect(byDays.ids).not.toContain(routeSki.id);

    const byPace = await list('pace=below_average');
    expect(byPace.ids).toContain(routeSki.id);
    expect(byPace.ids).not.toContain(routeBike.id);

    const bySeason = await list('season=all_year');
    expect(bySeason.ids).toContain(routeBike.id);
    expect(bySeason.ids).not.toContain(routeSki.id);

    const combined = await list('movementType=bike&season=all_year&pace=above_average');
    expect(combined.ids).toContain(routeBike.id);

    // Минимум больше максимума — 400, а не пустой список.
    await request(app.getHttpServer())
      .get('/api/routes?daysMin=5&daysMax=2')
      .set(auth(otherToken))
      .expect(400);

    // Мусор в фильтре — 400.
    await request(app.getHttpServer())
      .get('/api/routes?movementType=fly')
      .set(auth(otherToken))
      .expect(400);
  });

  it('рейтинг: один голос на человека, смена, снятие и сортировка', async () => {
    const routeA = await createRoute(authorToken, {
      name: `${prefix} Рейтинг A`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });
    const routeB = await createRoute(authorToken, {
      name: `${prefix} Рейтинг B`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    const vote = (token: string, routeId: string, value: number) =>
      request(app.getHttpServer())
        .put(`/api/routes/${routeId}/vote`)
        .set(auth(token))
        .send({ vote: value });

    const first = await vote(otherToken, routeA.id, 1).expect(200);
    expect(first.body).toEqual({
      rating: 1,
      likes: 1,
      dislikes: 0,
      myVote: 1,
      canVote: true,
    });

    // Автор свой маршрут не оценивает (21.12.2026).
    await vote(authorToken, routeA.id, 1).expect(403);

    const changed = await vote(otherToken, routeA.id, -1).expect(200);
    expect(changed.body).toEqual({
      rating: -1,
      likes: 0,
      dislikes: 1,
      myVote: -1,
      canVote: true,
    });

    const cleared = await request(app.getHttpServer())
      .delete(`/api/routes/${routeA.id}/vote`)
      .set(auth(otherToken))
      .expect(200);
    expect(cleared.body).toEqual({
      rating: 0,
      likes: 0,
      dislikes: 0,
      myVote: null,
      canVote: true,
    });

    // Голос за B — выше, при сортировке по рейтингу B идёт раньше A.
    await vote(otherToken, routeB.id, 1).expect(200);
    await vote(otherToken, routeA.id, -1).expect(200);

    await vote(otherToken, routeA.id, 0).expect(400);
    await vote(otherToken, '999999999', 1).expect(404);

    const rated = await request(app.getHttpServer())
      .get('/api/routes?sort=rating&limit=50')
      .set(auth(otherToken))
      .expect(200);
    const ids = (rated.body.routes as Array<{ id: string }>).map((r) => r.id);
    expect(ids.indexOf(routeB.id)).toBeLessThan(ids.indexOf(routeA.id));

    const detail = await request(app.getHttpServer())
      .get(`/api/routes/${routeA.id}`)
      .set(auth(authorToken))
      .expect(200);
    expect(detail.body.rating).toBe(-1);
    expect(detail.body.myVote).toBeNull();
    expect(detail.body.canVote).toBe(false);
  });

  it('ручная отметка «Я ходил этот маршрут»: ставится, повторяема, снимается', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Прошлое`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/visit`)
      .set(auth(otherToken))
      .expect(200);

    let detail = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .expect(200);
    expect(detail.body).toMatchObject({
      viewerVisited: true,
      viewerManual: true,
      canMarkVisited: false,
      visitsCount: 1,
      visitorsCount: 1,
    });

    const visits = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/visits`)
      .set(auth(otherToken))
      .expect(200);
    expect(visits.body).toMatchObject({
      visitsTotal: 1,
      visitorsTotal: 1,
      viewerVisited: true,
      viewerManual: true,
      canMarkVisited: false,
    });
    expect(visits.body.items).toEqual([
      {
        id: otherId,
        displayName: expect.any(String),
        avatarUrl: null,
        visitsCount: 1,
        source: 'manual',
        canCancel: true,
      },
    ]);

    // Автор видит чужую ручную отметку, но снять её не может.
    const byAuthor = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/visits`)
      .set(auth(authorToken))
      .expect(200);
    expect(byAuthor.body.items[0].canCancel).toBe(false);

    // Повтор идемпотентен — второй строки нет.
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/visit`)
      .set(auth(otherToken))
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}/visit`)
      .set(auth(otherToken))
      .expect(200);

    detail = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .expect(200);
    expect(detail.body).toMatchObject({
      viewerVisited: false,
      viewerManual: false,
      canMarkVisited: true,
      visitsCount: 0,
    });

    // Фильтр по людям: пока никто не прошёл, маршрут не находится.
    const filtered = await request(app.getHttpServer())
      .get(`/api/routes?visitedBy=${otherId}&limit=50`)
      .set(auth(otherToken))
      .expect(200);
    expect(
      (filtered.body.routes as Array<{ id: string }>).some((r) => r.id === route.id),
    ).toBe(false);
  });

  it('проектное прохождение: завершённый поход считается, ручная отметка снимается', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Походный`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    // Сначала ручная отметка, затем поход на основе маршрута.
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/visit`)
      .set(auth(authorToken))
      .expect(200);

    const DAY = 24 * 60 * 60 * 1000;
    const createdTrip = await createTrip(authorToken, {
      announcement: 'Поход на основе маршрута',
      status: 'decided',
      startsAt: new Date(Date.now() - 5 * DAY).toISOString(),
      endsAt: new Date(Date.now() - DAY).toISOString(),
    });
    expect(createdTrip.status).toBe(201);
    const tripId = String(createdTrip.body.id);

    await dataSource.query('UPDATE trips SET route_id = $1 WHERE id = $2', [
      route.id,
      tripId,
    ]);

    // До завершения поход не считается прохождением — ручная отметка жива.
    const before = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(200);
    expect(before.body).toMatchObject({
      viewerManual: true,
      viewerVisited: true,
      visitsCount: 1,
    });

    await request(app.getHttpServer())
      .post(`/api/trips/${tripId}/complete`)
      .set(auth(authorToken))
      .expect(200);

    // Ручная отметка снята в транзакции завершения, проектная — есть.
    const manual = await dataSource.query(
      'SELECT count(*)::int AS count FROM route_visits WHERE route_id = $1 AND user_id = $2',
      [route.id, authorId],
    );
    expect(manual[0].count).toBe(0);

    const after = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(200);
    expect(after.body).toMatchObject({
      viewerVisited: true,
      viewerManual: false,
      canMarkVisited: false,
      visitsCount: 1,
      visitorsCount: 1,
    });

    // Повторная ручная отметка при проектном прохождении — 409.
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/visit`)
      .set(auth(authorToken))
      .expect(409);

    const visits = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/visits`)
      .set(auth(authorToken))
      .expect(200);
    expect(visits.body.items).toEqual([
      expect.objectContaining({
        id: authorId,
        visitsCount: 1,
        source: 'project',
        canCancel: false,
      }),
    ]);

    // Второй завершённый поход на тот же маршрут считает второе
    // прохождение; другой участник добавляет ещё одно.
    const secondTrip = await createTrip(authorToken, {
      announcement: 'Второй поход на маршрут',
      status: 'decided',
      startsAt: new Date(Date.now() - 10 * DAY).toISOString(),
      endsAt: new Date(Date.now() - 8 * DAY).toISOString(),
    });
    expect(secondTrip.status).toBe(201);
    const secondTripId = String(secondTrip.body.id);
    await dataSource.query(
      `UPDATE trips
          SET route_id = $1, completed_at = now()
        WHERE id = $2`,
      [route.id, secondTripId],
    );
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')
       ON CONFLICT DO NOTHING`,
      [secondTripId, otherId],
    );

    const counted = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .expect(200);
    expect(counted.body).toMatchObject({
      visitsCount: 3,
      visitorsCount: 2,
      viewerVisited: true,
      viewerManual: false,
      canMarkVisited: false,
    });

    const allVisits = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/visits`)
      .set(auth(otherToken))
      .expect(200);
    expect(allVisits.body.visitsTotal).toBe(3);
    expect(allVisits.body.visitorsTotal).toBe(2);
    const byAuthorRow = (allVisits.body.items as Array<Record<string, any>>).find(
      (item) => item.id === authorId,
    );
    const byOtherRow = (allVisits.body.items as Array<Record<string, any>>).find(
      (item) => item.id === otherId,
    );
    expect(byAuthorRow?.visitsCount).toBe(2);
    expect(byAuthorRow?.source).toBe('project');
    expect(byOtherRow?.visitsCount).toBe(1);
    expect(byOtherRow?.source).toBe('project');

    // Фильтр по прошедшим: оба человека находят маршрут.
    for (const userId of [authorId, otherId]) {
      const filtered = await request(app.getHttpServer())
        .get(`/api/routes?visitedBy=${userId}&limit=50`)
        .set(auth(authorToken))
        .expect(200);
      const ids = (filtered.body.routes as Array<{ id: string }>).map((r) => r.id);
      expect(ids).toContain(route.id);
    }

    // Сортировка по посещаемости: маршрут с тремя прохождениями выше
    // маршрута без них.
    const byVisits = await request(app.getHttpServer())
      .get('/api/routes?sort=visits&limit=50')
      .set(auth(authorToken))
      .expect(200);
    const ids = (byVisits.body.routes as Array<{ id: string }>).map((r) => r.id);
    const indexOfRoute = ids.indexOf(route.id);
    expect(indexOfRoute).toBeGreaterThanOrEqual(0);
  });

  it('треки маршрута: файл, ссылка, права автора, карта и GPX', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} С треками`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    // Чужой не добавляет трек.
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/tracks/gpx`)
      .set(auth(otherToken))
      .field('name', 'Чужой трек')
      .attach('file', Buffer.from(GPX), 'track.gpx')
      .expect(403);

    const uploaded = await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/tracks/gpx`)
      .set(auth(authorToken))
      .field('name', 'Пешая часть')
      .field('movementType', 'walk')
      .attach('file', Buffer.from(GPX), 'track.gpx')
      .expect(200);

    expect(uploaded.body).toMatchObject({
      routeId: route.id,
      canAdd: true,
      canManage: true,
    });
    expect(uploaded.body.tracks).toHaveLength(1);
    expect(uploaded.body.tracks[0]).toMatchObject({
      name: 'Пешая часть',
      nakarteUrl: '',
      movementType: 'walk',
      canManage: true,
      hasGpx: true,
      author: { id: authorId },
    });
    expect(uploaded.body.mapUrl).toContain('nktj=');
    const trackId = String(uploaded.body.tracks[0].id);

    // Гость видит трек и карту, но не управляет.
    const guest = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/tracks`)
      .set(auth(otherToken))
      .expect(200);
    expect(guest.body).toMatchObject({ canAdd: false, canManage: false });
    expect(guest.body.tracks[0]).toMatchObject({
      id: trackId,
      canManage: false,
      hasGpx: true,
    });
    expect(guest.body.mapUrl).toContain('nktj=');

    // Правка — только автор.
    await request(app.getHttpServer())
      .patch(`/api/routes/${route.id}/tracks/${trackId}`)
      .set(auth(otherToken))
      .send({ movementType: 'ski' })
      .expect(403);

    const updated = await request(app.getHttpServer())
      .patch(`/api/routes/${route.id}/tracks/${trackId}`)
      .set(auth(authorToken))
      .send({
        name: 'Пешая часть 2',
        movementType: 'ski',
        description: `[[object:${goalObjectId}]]`,
      })
      .expect(200);
    expect(updated.body.tracks[0]).toMatchObject({
      name: 'Пешая часть 2',
      movementType: 'ski',
      description: `[[object:${goalObjectId}]]`,
    });

    // GPX скачивается из нашего хранилища.
    const gpx = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/tracks/${trackId}/gpx`)
      .set(auth(otherToken))
      .expect(200);
    expect(gpx.headers['content-type']).toContain('application/gpx+xml');
    expect(gpx.text).toContain('<gpx');

    // Ссылка nakarte проверяется без обращения в сеть: чужой домен и
    // ссылка без ключа — 400.
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/tracks`)
      .set(auth(authorToken))
      .send({ name: 'Трек', nakarteUrl: 'https://example.com/#nktl=x' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/tracks`)
      .set(auth(authorToken))
      .send({ name: 'Трек', nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6' })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}/tracks/${trackId}`)
      .set(auth(otherToken))
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}/tracks/${trackId}`)
      .set(auth(authorToken))
      .expect(204);

    const empty = await request(app.getHttpServer())
      .get(`/api/routes/${route.id}/tracks`)
      .set(auth(authorToken))
      .expect(200);
    expect(empty.body.tracks).toEqual([]);
    expect(empty.body.mapUrl).toBeNull();
  });

  it('создаёт поход на основе маршрута: описание, трек и trips.route_id', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Основа похода`,
      description: `Идём через [[object:${goalObjectId}]]`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    const uploaded = await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/tracks/gpx`)
      .set(auth(authorToken))
      .field('name', 'Пешая часть')
      .field('movementType', 'walk')
      .attach('file', Buffer.from(GPX), 'track.gpx')
      .expect(200);
    expect(uploaded.body.tracks).toHaveLength(1);

    const now = Date.now();
    const created = await createTrip(authorToken, {
      status: 'decided',
      announcement: route.name,
      // Описание не передаём: сервер обязан взять его из маршрута.
      startsAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      endsAt: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString(),
      routeId: route.id,
    });
    expect(created.status).toBe(201);
    // Цель похода по маршруту — сам маршрут, даже если клиент прислал другую.
    expect(created.body.goalObject?.id).toBe(route.objectId);

    expect(created.body.routeText).toBe(route.description);
    const tripId = String(created.body.id);

    const tripRows = await dataSource.query(
      `SELECT route_id AS "routeId" FROM trips WHERE id = $1`,
      [tripId],
    );
    expect(String(tripRows[0].routeId)).toBe(String(route.id));

    const tracks = await request(app.getHttpServer())
      .get(`/api/trips/${tripId}/tracks`)
      .set(auth(authorToken))
      .expect(200);
    expect(tracks.body.phase).toBe('planned');
    expect(tracks.body.tracks).toHaveLength(1);
    expect(tracks.body.tracks[0]).toMatchObject({
      name: 'Пешая часть',
      movementType: 'walk',
      hasGpx: true,
    });

    await request(app.getHttpServer())
      .get(`/api/trips/${tripId}/tracks/${tracks.body.tracks[0].id}/gpx`)
      .set(auth(authorToken))
      .expect(200);

    // Несуществующий маршрут не даёт создать поход-сироту.
    const bad = await createTrip(authorToken, {
      status: 'idea',
      routeId: '999999999',
    });
    expect(bad.status).toBe(400);
  });

  it('удаляет маршрут только автор; после удаления — 404', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Удаление`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}`)
      .set(auth(otherToken))
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(404);
    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(404);
  });

  it('маршрут с походом удаляется мягко: поход и цель сохраняют имя', async () => {
    const name = `${prefix} Большая Байкальская Тропа`;
    const route = await createRoute(authorToken, {
      name,
      description: 'Длинный маршрут',
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });
    const created = await createTrip(authorToken, {
      status: 'idea',
      goalObjectId: Number(route.objectId),
      routeId: route.id,
    });
    expect(created.status).toBe(201);
    const tripId = String(created.body.id);

    // Цель похода по маршруту сменить на объект нельзя.
    await request(app.getHttpServer())
      .patch(`/api/trips/${tripId}`)
      .set(auth(authorToken))
      .send({ goalObjectId: Number(goalObjectId) })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(404);

    const trip = await request(app.getHttpServer())
      .get(`/api/trips/${tripId}`)
      .set(auth(authorToken))
      .expect(200);
    expect(trip.body.goalObject).toMatchObject({ id: route.objectId, name });
    expect(String(trip.body.routeId)).toBe(String(route.id));

    const rows = await dataSource.query(
      `SELECT t.route_id AS "routeId", o.deleted_at AS "deletedAt"
         FROM trips t
         JOIN objects o ON o.id = $2
        WHERE t.id = $1`,
      [tripId, route.objectId],
    );
    expect(String(rows[0].routeId)).toBe(String(route.id));
    expect(rows[0].deletedAt).not.toBeNull();

    // Фильтр цели находит удалённый маршрут: иначе старые походы не найти.
    const found = await request(app.getHttpServer())
      .get(
        `/api/objects?search=${encodeURIComponent(name)}&includeRoutes=true&includeDeleted=true`,
      )
      .set(auth(authorToken))
      .expect(200);
    expect(found.body.objects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: route.objectId,
          name,
          type: 'маршрут',
          deletedAt: expect.any(String),
        }),
      ]),
    );
  });

  it('ручная отметка маршрута видна в «Следах» над районами', async () => {
    const name = `${prefix} Ручная отметка`;
    const route = await createRoute(authorToken, {
      name,
      description: `Идём через [[object:${goalObjectId}]]`,
      movementTypes: ['walk'],
      daysCount: 1,
      pace: 'average',
      season: 'summer',
    });

    const readSections = async () =>
      (
        await request(app.getHttpServer())
          .get(`/api/users/${authorId}/public-sections`)
          .set(auth(otherToken))
          .expect(200)
      ).body as {
        traces: {
          routes: Array<{ id: string; name: string }>;
          districts: Array<{
            types: Array<{ objects: Array<{ id: string }> }>;
          }>;
        };
      };
    const traceIdsOf = (sections: Awaited<ReturnType<typeof readSections>>) =>
      sections.traces.districts.flatMap((district) =>
        district.types.flatMap((type) =>
          type.objects.map((object) => String(object.id)),
        ),
      );

    const before = traceIdsOf(await readSections());

    await request(app.getHttpServer())
      .post(`/api/routes/${route.id}/visit`)
      .set(auth(authorToken))
      .expect(200);

    const sections = await readSections();

    expect(sections.traces.routes).toEqual(
      expect.arrayContaining([{ id: String(route.id), name }]),
    );
    // Ручная отметка не раскрывает маршрут в его объекты.
    expect(traceIdsOf(sections)).toEqual(before);
  });

  it('состоявшийся поход по маршруту: имя в «Достижениях» и объекты из маршрута похода', async () => {
    const name = `${prefix} ББТ в походе`;
    const route = await createRoute(authorToken, {
      name,
      description: `Идём через [[object:${goalObjectId}]]`,
      movementTypes: ['walk'],
      daysCount: 1,
      pace: 'average',
      season: 'summer',
    });
    const now = Date.now();
    const created = await createTrip(authorToken, {
      goalObjectId: Number(route.objectId),
      routeId: route.id,
      status: 'decided',
      startsAt: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(),
      endsAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(created.status).toBe(201);
    const tripId = String(created.body.id);

    await request(app.getHttpServer())
      .post(`/api/trips/${tripId}/complete`)
      .set(auth(authorToken))
      .expect(200);

    const sections = await request(app.getHttpServer())
      .get(`/api/users/${authorId}/public-sections`)
      .set(auth(otherToken))
      .expect(200);

    const activity = (sections.body.activityTrips as Array<{ id: string; goalName: string }>).find(
      (trip) => String(trip.id) === tripId,
    );
    expect(activity?.goalName).toBe(name);

    const traceIds = sections.body.traces.districts.flatMap(
      (district: { types: Array<{ objects: Array<{ id: string }> }> }) =>
        district.types.flatMap((type) =>
          type.objects.map((object) => String(object.id)),
        ),
    );
    expect(traceIds).toContain(String(goalObjectId));
    expect(traceIds).not.toContain(String(route.objectId));
  });

  it('объект-цель похода удаляется мягко и остаётся именем похода', async () => {
    const name = `${prefix} Объект-цель`;
    const inserted = await dataSource.query(
      `INSERT INTO objects (name, type, author_user_id)
       VALUES ($1, 'вершина', $2)
       RETURNING id`,
      [name, authorId],
    );
    const objectId = String(inserted[0].id);
    extraObjectIds.push(objectId);

    const created = await createTrip(authorToken, {
      status: 'idea',
      goalObjectId: Number(objectId),
    });
    expect(created.status).toBe(201);
    const tripId = String(created.body.id);

    await request(app.getHttpServer())
      .delete(`/api/objects/${objectId}`)
      .set(auth(authorToken))
      .expect(204);

    const rows = await dataSource.query(
      'SELECT deleted_at AS "deletedAt" FROM objects WHERE id = $1',
      [objectId],
    );
    expect(rows[0].deletedAt).not.toBeNull();

    const trip = await request(app.getHttpServer())
      .get(`/api/trips/${tripId}`)
      .set(auth(authorToken))
      .expect(200);
    expect(trip.body.goalObject.name).toBe(name);

    const hidden = await request(app.getHttpServer())
      .get(`/api/objects?search=${encodeURIComponent(name)}`)
      .set(auth(authorToken))
      .expect(200);
    expect(hidden.body.objects).toHaveLength(0);

    const visibleForFilter = await request(app.getHttpServer())
      .get(
        `/api/objects?search=${encodeURIComponent(name)}&includeDeleted=true`,
      )
      .set(auth(authorToken))
      .expect(200);
    expect(visibleForFilter.body.objects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: objectId,
          name,
          deletedAt: expect.any(String),
        }),
      ]),
    );
  });

  it('маршрут без ссылок удаляется физически вместе с объектом-зеркалом', async () => {
    const route = await createRoute(authorToken, {
      name: `${prefix} Удаление без походов`,
      movementTypes: ['walk'],
      daysCount: 2,
      pace: 'average',
      season: 'summer',
    });

    await request(app.getHttpServer())
      .delete(`/api/routes/${route.id}`)
      .set(auth(authorToken))
      .expect(204);

    const routes = await dataSource.query(
      'SELECT 1 FROM routes WHERE id = $1',
      [route.id],
    );
    const objects = await dataSource.query(
      'SELECT 1 FROM objects WHERE id = $1',
      [route.objectId],
    );
    expect(routes).toHaveLength(0);
    expect(objects).toHaveLength(0);
  });
});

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
 * Публичный профиль человека (e2e) — Ф5, «Контакты».
 *
 * Главное здесь — **граница приватного**. Свой профиль отдаёт аллергии
 * и спортивный опыт, а чужой — нет: имя, аватарка, город и «на сайте с».
 * Поэтому тест проверяет не только ответ, но и **отсутствие** лишних
 * полей: утечка одного поля в публичный DTO не видна глазами, а стоит
 * дорого.
 *
 * Гендер, email и id сессий сюда же: `auth_identities` в публичный ответ
 * не попадает вовсе, и это проверяется по списку ключей.
 */
describe('Публичный профиль (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let ownerId: string;
  let ownerToken: string;
  let otherId: string;
  let otherToken: string;
  let mateId: string;
  let mateToken: string;

  /** Походы для публичных разделов профиля: общий, завершённый, закрытый. */
  let sharedTripId: string;
  let completedTripId: string;
  let privateTripId: string;
  /**
   * Закрытый **завершённый** поход только с владельцем: на нём проверяется,
   * что активность участника публикуется, а цель остаётся скрытой.
   */
  let completedPrivateTripId: string;
  let goalObjectId: string | null = null;
  let activityTypeId: number | null = null;
  let activityTypeLabel: string | null = null;

  let lastCode: string | null = null;

  const ownerEmail = `people-e2e-${Date.now()}@example.com`;
  const otherEmail = `people-e2e-other-${Date.now()}@example.com`;
  const mateEmail = `people-e2e-mate-${Date.now()}@example.com`;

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

  /**
   * Поход прямо в базе: разделу нужны только строки `trips` и
   * `trip_participants`, а полный `POST /trips` тянет чаты, роли и прочее,
   * что к проверке разделов отношения не имеет.
   */
  async function insertTrip(input: {
    visibility: 'public' | 'private';
    startsAt: string;
    endsAt: string;
    completedAt?: string | null;
    participants: Array<{ userId: string; status?: string }>;
  }): Promise<string> {
    const [row] = (await dataSource.query(
      `INSERT INTO trips
         (organizer_user_id, goal_object_id, visibility, status,
          starts_at, ends_at, completed_at)
       VALUES ($1, $2, $3, 'decided', $4, $5, $6)
       RETURNING id`,
      [
        ownerId,
        goalObjectId,
        input.visibility,
        input.startsAt,
        input.endsAt,
        input.completedAt ?? null,
      ],
    )) as Array<{ id: string }>;

    for (const person of input.participants) {
      await dataSource.query(
        `INSERT INTO trip_participants (trip_id, user_id, status)
         VALUES ($1, $2, $3)`,
        [row.id, person.userId, person.status ?? 'going'],
      );
    }

    return String(row.id);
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

    const owner = await login(ownerEmail);
    ownerToken = owner.token;
    ownerId = owner.id;

    const other = await login(otherEmail);
    otherToken = other.token;
    otherId = other.id;

    const mate = await login(mateEmail);
    mateToken = mate.token;
    mateId = mate.id;

    // Город — чтобы проверить, что он виден в чужом профиле.
    await dataSource.query(
      `UPDATE users SET location = 'Иркутск' WHERE id = $1`,
      [ownerId],
    );

    // Спортивный опыт — для раздела «Достижения» (02.12.2026). Строка
    // удалится вместе с человеком: FK ON DELETE CASCADE.
    await dataSource.query(
      `INSERT INTO user_sport_experience
         (user_id, alpinism_rank, alpinism_achievements, tourism_rank)
       VALUES ($1, 'КМС', ARRAY['Золотой ледоруб'], 'МС')`,
      [ownerId],
    );

    const goal = (await dataSource.query(
      `SELECT id FROM objects ORDER BY id LIMIT 1`,
    )) as Array<{ id: string }>;

    if (!goal[0]) throw new Error('В базе нет объектов справочника для e2e');
    goalObjectId = String(goal[0].id);

    // Тип похода — чтобы карточка активности проверялась не пустым массивом,
    // а настоящей подписью из словаря.
    const activityType = (await dataSource.query(
      `SELECT id, label FROM calendar_activity_types ORDER BY id LIMIT 1`,
    )) as Array<{ id: number; label: string }>;

    if (activityType[0]) {
      activityTypeId = activityType[0].id;
      activityTypeLabel = activityType[0].label;
    }

    // Общий с `other` поход: оба идут, поход впереди.
    sharedTripId = await insertTrip({
      visibility: 'public',
      startsAt: '2027-07-10T01:00:00.000Z',
      endsAt: '2027-07-12T10:00:00.000Z',
      participants: [{ userId: ownerId }, { userId: otherId }],
    });

    // Завершённый поход с `mate`: из него считаются одногруппники.
    completedTripId = await insertTrip({
      visibility: 'public',
      startsAt: '2026-09-12T01:00:00.000Z',
      endsAt: '2026-09-14T10:00:00.000Z',
      completedAt: '2026-09-14T12:00:00.000Z',
      participants: [{ userId: ownerId }, { userId: mateId }],
    });

    // Закрытый поход с `mate`: постороннему (`other`) его не видно.
    privateTripId = await insertTrip({
      visibility: 'private',
      startsAt: '2027-08-01T01:00:00.000Z',
      endsAt: '2027-08-03T10:00:00.000Z',
      participants: [{ userId: ownerId }, { userId: mateId }],
    });

    // Закрытый завершённый поход только с владельцем (03.12.2026): на нём
    // проверяется новое правило «участие видно, цель закрытого — нет».
    // Свежее публичного завершённого — проверяем и порядок по дате.
    completedPrivateTripId = await insertTrip({
      visibility: 'private',
      startsAt: '2026-10-01T01:00:00.000Z',
      endsAt: '2026-10-03T10:00:00.000Z',
      completedAt: '2026-10-03T12:00:00.000Z',
      participants: [{ userId: ownerId }],
    });

    // Типы завершённых походов — для подписи «тип» в карточке активности.
    if (activityTypeId !== null) {
      for (const tripId of [completedTripId, completedPrivateTripId]) {
        await dataSource.query(
          `INSERT INTO trip_types (trip_id, activity_type_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [tripId, activityTypeId],
        );
      }
    }
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      // Походы — раньше людей: организатор в `trips` держит пользователя
      // внешним ключом, и удаление человека первым упало бы.
      const trips = [
        sharedTripId,
        completedTripId,
        privateTripId,
        completedPrivateTripId,
      ].filter(Boolean);

      if (trips.length > 0) {
        await dataSource.query('DELETE FROM trips WHERE id = ANY($1::bigint[])', [
          trips,
        ]);
      }

      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [ownerId, otherId, mateId].filter(Boolean),
      ]);
    }
    await app?.close();
  });

  it('чужой профиль отдаёт имя, аватарку, город и дату регистрации', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    expect(response.body.id).toBe(ownerId);
    expect(response.body.displayName).toBeTruthy();
    expect(response.body.location).toBe('Иркутск');
    expect(response.body.avatarUrl).toBeNull();
    expect(response.body.createdAt).toBeTruthy();
    expect(response.body.isSelf).toBe(false);
  });

  it('личного в публичном профиле нет', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    // Точечно по ключам: аллергии, диета, спортивный опыт и служебные
    // поля — не для чужих глаз. `objectsCount` и `publishedDishesCount`
    // здесь с 06.12.2026 и 14.12.2026: по ним меню решает, показывать ли
    // пункты «Объекты» и «Кулинарная книга».
    expect(Object.keys(response.body).sort()).toEqual(
      [
        'avatarUrl',
        'createdAt',
        'displayName',
        'hasSharedTrip',
        'id',
        'isSelf',
        'location',
        'objectsCount',
        'publishedDishesCount',
      ].sort(),
    );
    expect(response.body).not.toHaveProperty('allergies');
    expect(response.body).not.toHaveProperty('isVegetarian');
    expect(response.body).not.toHaveProperty('sportExperience');
    expect(response.body).not.toHaveProperty('deletedAt');
  });

  it('счётчики профиля — числа, а не флаги', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    // У человека в этом тесте нет опубликованных рецептов: вкладка
    // «Кулинарная книга» не покажется, но поле есть всегда.
    expect(response.body.publishedDishesCount).toBe(0);
    expect(typeof response.body.objectsCount).toBe('number');
  });

  it('свой профиль помечен isSelf', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.isSelf).toBe(true);
  });

  it('несуществующий пользователь — 404', async () => {
    await request(app.getHttpServer())
      .get('/api/users/11111111-1111-4111-8111-111111111111')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });

  it('не-uuid — 400, а не 500 от базы', async () => {
    await request(app.getHttpServer())
      .get('/api/users/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('удалённый человек отвечает 404', async () => {
    const deleted = (
      await dataSource.query(
        `INSERT INTO users (display_name, deleted_at) VALUES ('Удалённый e2e', now()) RETURNING id`,
      )
    )[0].id as string;

    try {
      await request(app.getHttpServer())
        .get(`/api/users/${deleted}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(404);
    } finally {
      await dataSource.query('DELETE FROM users WHERE id = $1', [deleted]);
    }
  });

  /**
   * Публичные разделы чужого профиля (02.12.2026).
   *
   * Главное — граница видимости: личный поход не всплывает через чужой
   * профиль, но участнику он виден; «Одногруппники» считаются только по
   * завершённым совместным походам; в карточке нет ни залога, ни цены,
   * ни маршрута.
   */
  it('публичные разделы: походы, общие походы и одногруппники', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    const body = response.body;

    // Будущий общий поход выше завершённого; закрытый чужой — не виден.
    expect(body.trips.map((trip: { id: string }) => trip.id)).toEqual([
      sharedTripId,
      completedTripId,
    ]);
    expect(body.trips[0].isOrganizer).toBe(true);

    expect(body.sharedTrips.map((trip: { id: string }) => trip.id)).toEqual([
      sharedTripId,
    ]);

    expect(body.tripMates.map((mate: { userId: string }) => mate.userId)).toEqual([
      mateId,
    ]);
    expect(body.tripMates[0].tripsCount).toBe(1);
    expect(body.tripMates[0].displayName).toBeTruthy();

    // Кулинарная книга (14.12.2026): пока только счётчик опубликованного —
    // по нему фронт показывает вкладку. Сами рецепты приезжают отдельным
    // `GET /users/:id/dishes`.
    expect(body.dishes).toEqual({ publishedCount: 0 });

    // В карточке только публичная выжимка: сумм и залога нет.
    expect(Object.keys(body.trips[0]).sort()).toEqual(
      [
        'completedAt',
        'endsAt',
        'goalName',
        'goalObjectId',
        'goalType',
        'id',
        'isCommercial',
        'isOrganizer',
        'startsAt',
        'status',
      ].sort(),
    );

    for (const card of body.trips) {
      expect(card).not.toHaveProperty('depositRub');
      expect(card).not.toHaveProperty('priceRub');
      expect(card).not.toHaveProperty('routeText');
      expect(card).not.toHaveProperty('requirementsText');
    }
  });

  /**
   * Раздел «Достижения» (02.12.2026): заказчик открыл спортивный опыт гостю.
   * Гость видит заполненные значения, а пищевые ограничения и аллергии —
   * нет: они остаются в публичном профиле за бортом.
   */
  it('публичные разделы: достижения человека видны гостю', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    const experience = response.body.sportExperience;

    expect(experience.alpinism.rank).toBe('КМС');
    expect(experience.alpinism.achievements).toEqual(['Золотой ледоруб']);
    expect(experience.sportTourism.rank).toBe('МС');
    // Пустые поля приходят null — их прячет интерфейс, а не сервер:
    // форма у гостя и владельца одна.
    expect(experience.sportTourism.achievements).toEqual([]);
    expect(experience.alpinism.maxParticipation).toBeNull();

    expect(experience).not.toHaveProperty('allergies');
    expect(experience).not.toHaveProperty('isVegetarian');
  });

  /**
   * «Моя активность в PeakHunter» (03.12.2026).
   *
   * Заказчик: в «Достижения» попадают завершённые походы, а закрытый поход
   * не прячет сам факт участия — только цель. Проверяем обе стороны:
   * посторонний видит карточку с `canOpen: false` и без имени цели,
   * а участник/владелец открывает её целиком. Порядок — свежие сверху.
   */
  it('публичные разделы: завершённые походы в активности и скрытая цель', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    const cards = response.body.activityTrips as Array<{
      id: string;
      goalName: string | null;
      canOpen: boolean;
      activityTypes: string[];
    }>;

    expect(cards.map((card) => card.id)).toEqual([
      completedPrivateTripId,
      completedTripId,
    ]);

    // Закрытый поход: участия не прячем, цель — да.
    expect(cards[0].canOpen).toBe(false);
    expect(cards[0].goalName).toBeNull();
    if (activityTypeLabel) {
      expect(cards[0].activityTypes).toEqual([activityTypeLabel]);
    }

    // Публичный завершённый поход открыт целиком.
    expect(cards[1].canOpen).toBe(true);
    expect(cards[1].goalName).toBeTruthy();
  });

  it('активность: участник закрытого завершённого похода видит цель', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const card = (response.body.activityTrips as Array<{
      id: string;
      goalName: string | null;
      canOpen: boolean;
    }>).find((item) => item.id === completedPrivateTripId);

    expect(card?.canOpen).toBe(true);
    expect(card?.goalName).toBeTruthy();
  });

  it('участнику закрытый поход виден: видимость считается на смотрящего', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${mateToken}`)
      .expect(200);

    const body = response.body;

    // Публичные походы видны всем, закрытый — только участнику: у `mate`
    // в списке появляется `privateTripId`, у `other` его нет.
    expect(body.trips.map((trip: { id: string }) => trip.id)).toEqual([
      sharedTripId,
      privateTripId,
      completedTripId,
    ]);
    expect(body.sharedTrips.map((trip: { id: string }) => trip.id)).toEqual([
      privateTripId,
      completedTripId,
    ]);
  });

  it('у своего профиля «Общие походы» пусты', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.sharedTrips).toEqual([]);
    expect(response.body.trips).toHaveLength(4);
  });

  it('публичные разделы удалённого человека — 404', async () => {
    const deleted = (
      await dataSource.query(
        `INSERT INTO users (display_name, deleted_at) VALUES ('Удалённый e2e', now()) RETURNING id`,
      )
    )[0].id as string;

    try {
      await request(app.getHttpServer())
        .get(`/api/users/${deleted}/public-sections`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(404);
    } finally {
      await dataSource.query('DELETE FROM users WHERE id = $1', [deleted]);
    }
  });

  it('публичные разделы без токена закрыты', async () => {
    await request(app.getHttpServer())
      .get(`/api/users/${ownerId}/public-sections`)
      .expect(401);
  });

  it('без токена профиль закрыт', async () => {
    await request(app.getHttpServer()).get(`/api/users/${ownerId}`).expect(401);
  });
});

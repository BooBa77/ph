import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';

/**
 * Layer 2 «Походного питания» (14.12.2026).
 *
 * Проверяем ровно решения заказчика:
 * - вкладка «Питание» есть только у решённого/завершённого; у «Планирую»
 *   её нет в списке, API — 409;
 * - пока роль `quartermaster` никому не дана, публичный слой не отдаётся
 *   даже организатору, личный слой работает;
 * - снятие роли с последнего завхоза без подтверждения — 409; с
 *   подтверждением публичный слой очищается, личное и чат остаются;
 * - уход последнего завхоза из похода — завхозом становится организатор,
 *   раскладка сохраняется;
 * - приёмы первого/последнего дня скрываются по времени старта/финиша,
 *   данные остаются, из плана и покупок приёмы исключены.
 */
describe('Питание Layer 2: завхоз и приёмы (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let organizerId: string;
  let organizerToken: string;
  let memberId: string;
  let memberToken: string;

  let objectId: string;
  let lastCode: string | null = null;

  const stamp = Date.now();

  async function login(email: string): Promise<{ token: string; id: string }> {
    await request(app.getHttpServer())
      .post('/api/auth/request-code')
      .send({ email })
      .expect(200);

    const verified = await request(app.getHttpServer())
      .post('/api/auth/verify-code')
      .send({ email, code: lastCode })
      .expect(200);

    return {
      token: verified.body.accessToken as string,
      id: verified.body.user.id as string,
    };
  }

  function call(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  }

  /** Местный час похода (Иркутск, UTC+8), как в остальных тестах. */
  function tripDate(daysFromNow: number, hour: number): string {
    const value = new Date(Date.now() + daysFromNow * 86_400_000);
    value.setHours(hour, 0, 0, 0);

    return value.toISOString();
  }

  async function createTrip(
    startsAt: string,
    endsAt: string,
    status: 'decided' | 'planning' = 'decided',
  ): Promise<string> {
    if (status === 'planning') {
      // API «Планирую» требует продолжительность/варианты; для проверки
      // вкладок достаточно строки в базе, как в соседних e2e.
      const rows = (await dataSource.query(
        `INSERT INTO trips (organizer_user_id, goal_object_id, route_text,
                            status, visibility, starts_at, ends_at)
         VALUES ($1, $2, '', 'planning', 'public', $3, $4) RETURNING id`,
        [organizerId, objectId, startsAt, endsAt],
      )) as Array<{ id: string }>;

      await dataSource.query(
        `INSERT INTO trip_participants (trip_id, user_id, status)
         VALUES ($1, $2, 'going')`,
        [rows[0].id, organizerId],
      );

      return rows[0].id;
    }

    const trip = await call('post', '/api/trips', organizerToken)
      .send({ goalObjectId: Number(objectId), status: 'decided', startsAt, endsAt })
      .expect(201);

    return trip.body.id as string;
  }

  async function joinMember(tripId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, 'going')
       ON CONFLICT DO NOTHING`,
      [tripId, memberId],
    );
  }

  async function assignQuartermaster(
    tripId: string,
    userId: string,
  ): Promise<void> {
    await call('put', `/api/trips/${tripId}/participants/${userId}/roles`, organizerToken)
      .send({ roleCodes: ['quartermaster'] })
      .expect(200);
  }

  async function deleteTrips(tripIds: string[]): Promise<void> {
    for (const tripId of tripIds) {
      await dataSource.query(
        `DELETE FROM trip_meal_dish_ingredients
          WHERE meal_dish_id IN (
            SELECT id FROM trip_meal_dishes
             WHERE meal_id IN (SELECT id FROM trip_meals WHERE trip_id = $1)
          )`,
        [tripId],
      );
      await dataSource.query(
        `DELETE FROM trip_meal_dishes
          WHERE meal_id IN (SELECT id FROM trip_meals WHERE trip_id = $1)`,
        [tripId],
      );
      await dataSource.query(`DELETE FROM trip_meals WHERE trip_id = $1`, [tripId]);
      await dataSource.query(`DELETE FROM trip_products WHERE trip_id = $1`, [tripId]);
      await dataSource.query(`DELETE FROM trips WHERE id = $1`, [tripId]);
    }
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
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((email) => {
      lastCode = realCreateCode(email);
      return lastCode;
    });

    const organizer = await login(`layer2-org-${stamp}@example.com`);
    organizerToken = organizer.token;
    organizerId = organizer.id;

    const member = await login(`layer2-member-${stamp}@example.com`);
    memberToken = member.token;
    memberId = member.id;

    objectId = (
      (await dataSource.query(
        `INSERT INTO objects (name, type) VALUES ($1, 'вершина') RETURNING id`,
        [`layer2-object-${stamp}`],
      )) as Array<{ id: string }>
    )[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('у «Планирую» вкладки нет: API — 409, в списке вкладок её нет', async () => {
    const tripId = await createTrip(
      tripDate(60, 7),
      tripDate(62, 19),
      'planning',
    );

    try {
      const tabs = await call('get', `/api/trips/${tripId}/tabs`, organizerToken)
        .expect(200);
      expect(
        (tabs.body.tabs as Array<{ code: string }>).map((tab) => tab.code),
      ).not.toContain('meals');

      await call('get', `/api/trips/${tripId}/meal-plan`, organizerToken).expect(409);
      await call('get', `/api/trips/${tripId}/my-meal-plan`, organizerToken).expect(409);
    } finally {
      await deleteTrips([tripId]);
    }
  });

  it('без завхоза публичный слой пуст, личный работает', async () => {
    const tripId = await createTrip(tripDate(50, 7), tripDate(52, 19));
    await joinMember(tripId);

    try {
      const plan = await call('get', `/api/trips/${tripId}/meal-plan`, organizerToken)
        .expect(200);

      expect(plan.body.quartermasterAssigned).toBe(false);
      expect(plan.body.canAssignQuartermaster).toBe(true);
      expect(plan.body.meals).toEqual([]);
      expect(plan.body.packages).toEqual([]);
      expect(plan.body.eaters.total).toBe(0);

      // Личный слой — можно: вкладка показывает его и без завхоза.
      const mine = await call('get', `/api/trips/${tripId}/my-meal-plan`, memberToken)
        .expect(200);
      expect(mine.body.quartermasterAssigned).toBe(false);

      // Публичную правку организатор без роли завхоза не получает.
      await call('post', `/api/trips/${tripId}/meals/1/dinner/lines`, organizerToken)
        .send({ name: `no-qm-${stamp}`, amount: 100 })
        .expect(409);
    } finally {
      await deleteTrips([tripId]);
    }
  });

  it('снятие последнего завхоза: 409 без подтверждения, с подтверждением чистит публичное и щадит личное и чат', async () => {
    const tripId = await createTrip(tripDate(50, 7), tripDate(52, 19));
    await joinMember(tripId);
    await assignQuartermaster(tripId, memberId);

    try {
      await call('post', `/api/trips/${tripId}/meals/1/dinner/lines`, memberToken)
        .send({ name: `public-${stamp}`, amount: 100 })
        .expect(200);
      await call('post', `/api/trips/${tripId}/my-meals/1/breakfast/lines`, memberToken)
        .send({ name: `personal-${stamp}`, amount: 30 })
        .expect(200);

      await call('put', `/api/trips/${tripId}/participants/${memberId}/roles`, organizerToken)
        .send({ roleCodes: [] })
        .expect(409);

      await call('put', `/api/trips/${tripId}/participants/${memberId}/roles`, organizerToken)
        .send({ roleCodes: [], confirmPublicMealCleanup: true })
        .expect(200);

      const rows = (await dataSource.query(
        `SELECT
           (SELECT count(*) FROM trip_meals
             WHERE trip_id = $1 AND eater_user_id IS NULL) AS public_meals,
           (SELECT count(*) FROM trip_meals
             WHERE trip_id = $1 AND eater_user_id = $2) AS personal_meals,
           (SELECT count(*) FROM messages m
              JOIN conversations c ON c.id = m.conversation_id
             WHERE c.trip_id = $1 AND c.kind = 'trip_meals') AS chat`,
        [tripId, memberId],
      )) as Array<{ public_meals: string; personal_meals: string; chat: string }>;

      expect(Number(rows[0].public_meals)).toBe(0);
      expect(Number(rows[0].personal_meals)).toBe(1);
      expect(Number(rows[0].chat)).toBeGreaterThan(0);

      // Публичного слоя снова нет, личный читается.
      const plan = await call('get', `/api/trips/${tripId}/meal-plan`, organizerToken)
        .expect(200);
      expect(plan.body.quartermasterAssigned).toBe(false);

      const mine = await call('get', `/api/trips/${tripId}/my-meal-plan`, memberToken)
        .expect(200);
      expect(
        (mine.body.meals as Array<{ products: Array<{ name: string }> }>).some(
          (meal) => meal.products.some((product) => product.name === `personal-${stamp}`),
        ),
      ).toBe(true);
    } finally {
      await deleteTrips([tripId]);
    }
  });

  it('уход последнего завхоза: завхозом становится организатор, раскладка цела', async () => {
    const tripId = await createTrip(tripDate(55, 7), tripDate(57, 19));
    await joinMember(tripId);
    await assignQuartermaster(tripId, memberId);

    try {
      await call('post', `/api/trips/${tripId}/meals/1/dinner/lines`, memberToken)
        .send({ name: `kept-${stamp}`, amount: 120 })
        .expect(200);

      await call('patch', `/api/trips/${tripId}/participants/me`, memberToken)
        .send({ status: 'declined' })
        .expect(200);

      const plan = await call('get', `/api/trips/${tripId}/meal-plan`, organizerToken)
        .expect(200);
      expect(plan.body.quartermasterAssigned).toBe(true);
      expect(
        (plan.body.meals as Array<{ products: Array<{ name: string }> }>).some(
          (meal) => meal.products.some((product) => product.name === `kept-${stamp}`),
        ),
      ).toBe(true);

      const roles = (await dataSource.query(
        `SELECT 1 FROM trip_participant_roles pr
           JOIN roles r ON r.id = pr.role_id
          WHERE pr.trip_id = $1 AND pr.user_id = $2
            AND r.code = 'quartermaster'`,
        [tripId, organizerId],
      )) as unknown[];

      expect(roles).toHaveLength(1);
    } finally {
      await deleteTrips([tripId]);
    }
  });

  it('приёмы первого/последнего дня скрыты, данные сохранены, покупки без них', async () => {
    // Старт 14:00 — завтрак и обед первого дня раньше старта.
    // Конец 18:00 — ужин последнего дня позже конца.
    const tripId = await createTrip(tripDate(45, 14), tripDate(47, 18));
    await assignQuartermaster(tripId, organizerId);

    try {
      const addLine = (day: number, kind: string, name: string) =>
        call('post', `/api/trips/${tripId}/meals/${day}/${kind}/lines`, organizerToken)
          .send({ name, amount: 100 });

      await addLine(1, 'breakfast', `hidden-b-${stamp}`).expect(200);
      await addLine(1, 'dinner', `shown-d-${stamp}`).expect(200);
      await addLine(3, 'lunch', `shown-l-${stamp}`).expect(200);
      await addLine(3, 'dinner', `hidden-d-${stamp}`).expect(200);

      const plan = await call('get', `/api/trips/${tripId}/meal-plan`, organizerToken)
        .expect(200);

      const mealKeys = (
        plan.body.meals as Array<{ dayIndex: number; kind: string }>
      ).map((meal) => `${meal.dayIndex}:${meal.kind}`);
      expect(mealKeys).toContain('1:dinner');
      expect(mealKeys).toContain('3:lunch');
      expect(mealKeys).not.toContain('1:breakfast');
      expect(mealKeys).not.toContain('3:dinner');

      const hidden = plan.body.hiddenMeals as Array<{
        dayIndex: number;
        kind: string;
        hasData: boolean;
      }>;
      expect(hidden).toEqual(
        expect.arrayContaining([
          { dayIndex: 1, kind: 'breakfast', hasData: true },
          { dayIndex: 3, kind: 'dinner', hasData: true },
        ]),
      );

      // Данные не удалены: строки скрытых приёмов живут в базе.
      const saved = (await dataSource.query(
        `SELECT count(*)::int AS count FROM trip_meal_lines l
           JOIN trip_meals m ON m.id = l.meal_id
          WHERE m.trip_id = $1`,
        [tripId],
      )) as Array<{ count: number }>;
      expect(saved[0].count).toBe(4);

      // Чек-лист — проекция плана: скрытых продуктов в нём нет.
      const checks = await call('get', `/api/trips/${tripId}/meal-checks`, organizerToken)
        .expect(200);
      const names = (checks.body.checks as Array<{ name: string }>).map(
        (row) => row.name,
      );
      expect(names).not.toContain(`hidden-b-${stamp}`);
      expect(names).not.toContain(`hidden-d-${stamp}`);
      expect(names).toContain(`shown-d-${stamp}`);
      expect(names).toContain(`shown-l-${stamp}`);
    } finally {
      await deleteTrips([tripId]);
    }
  });
});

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
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Проверяем то, чего не видит юнит-тест: шаблон по умолчанию появляется
 * вместе с человеком, чужие шаблоны не видны и не правятся (404, а не 403),
 * имя уникально без учёта регистра, а мусор в значениях — 400.
 *
 * Люди в шаблонах хранятся id-шниками, а в ответе идут с именем: чипсу
 * на экране нужно имя, и оно берётся из `users`, а не из памяти клиента.
 */
describe('Шаблоны фильтра походов (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let token: string;
  let userId: string;
  let strangerToken: string;
  let strangerId: string;
  let lastCode: string | null = null;

  const email = `filter-e2e-${Date.now()}@example.com`;
  const strangerEmail = `filter-e2e-stranger-${Date.now()}@example.com`;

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

    const author = await login(email);
    token = author.token;
    userId = author.id;

    const stranger = await login(strangerEmail);
    strangerToken = stranger.token;
    strangerId = stranger.id;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      // Шаблоны уходят каскадом вместе с человеком.
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [userId, strangerId],
      ]);
    }
    await app?.close();
  });

  async function myFilters() {
    const response = await request(app.getHttpServer())
      .get('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    return response.body.filters as Array<{
      id: string;
      name: string;
      notify: boolean;
      values: Record<string, unknown>;
      interestingUsers: Array<{ id: string; displayName: string }>;
      excludedUsers: Array<{ id: string; displayName: string }>;
    }>;
  }

  async function myState() {
    const response = await request(app.getHttpServer())
      .get('/api/trip-filters/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    return response.body as {
      baseFilterId: string | null;
      notify: boolean;
      values: Record<string, any>;
      interestingUsers: Array<{ id: string; displayName: string }>;
      excludedUsers: Array<{ id: string; displayName: string }>;
    };
  }

  it('у нового человека есть «Следующие выходные», остальное — любое', async () => {
    const filters = await myFilters();

    expect(filters).toHaveLength(1);
    expect(filters[0].name).toBe('Следующие выходные');
    expect(filters[0].values).toMatchObject({
      isCommercial: null,
      isOfficial: null,
      openParticipation: null,
      hasOvernight: null,
      activityTypeIds: [],
      goalObjectIds: [],
      statuses: [],
      dates: [{ kind: 'weekend' }],
      interestingUserIds: [],
      excludedUserIds: [],
    });
  });

  it('шаблон создаётся со значениями, люди приходят с именами', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: '  Выходные без ночёвки  ',
        notify: true,
        values: {
          hasOvernight: false,
          statuses: ['decided'],
          dates: [
            { kind: 'weekend' },
            { kind: 'range', from: '2027-07-01', to: '2027-07-08' },
          ],
          interestingUserIds: [strangerId],
          excludedUserIds: [strangerId],
        },
      })
      .expect(201);

    expect(response.body.name).toBe('Выходные без ночёвки');
    expect(response.body.notify).toBe(true);
    expect(response.body.values.dates).toHaveLength(2);
    // Имя берётся из `users`, а не приходит с клиента.
    expect(response.body.interestingUsers[0]).toMatchObject({
      id: strangerId,
    });
    expect(response.body.interestingUsers[0].displayName).toBeTruthy();
    expect(response.body.excludedUsers[0].id).toBe(strangerId);

    const filters = await myFilters();
    expect(filters.map((filter) => filter.name)).toEqual([
      'Следующие выходные',
      'Выходные без ночёвки',
    ]);
  });

  it('пять состояний «Готовности» принимаются и хранятся', async () => {
    /**
     * Заказчик (30.11.2026): «нужны флаги: „Мечта“, „Планируемые“,
     * „Решённые“, „Завершённые“, „Отменённые“». Завершённые и отменённые —
     * не `trips.status`, а итоги жизни похода, поэтому это отдельные
     * значения фильтра.
     */
    const statuses = ['idea', 'planning', 'decided', 'completed', 'cancelled'];

    const response = await request(app.getHttpServer())
      .post('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Все состояния', values: { statuses } })
      .expect(201);

    expect(response.body.values.statuses).toEqual(statuses);

    // Шаблон временный: следующий тест сверяет полный список по именам.
    await request(app.getHttpServer())
      .delete(`/api/trip-filters/${response.body.id as string}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
  });

  it('текущий фильтр по умолчанию — «Следующие выходные»', async () => {
    const filters = await myFilters();
    const state = await myState();

    expect(state.baseFilterId).toBe(filters[0].id);
    expect(state.values.dates).toEqual([{ kind: 'weekend' }]);
    expect(state.notify).toBe(false);
  });

  it('текущий фильтр хранится в БД и виден второму устройству', async () => {
    const filters = await myFilters();
    const base = filters.find((filter) => filter.name === 'Следующие выходные')!;

    const response = await request(app.getHttpServer())
      .put('/api/trip-filters/current')
      .set('Authorization', `Bearer ${token}`)
      .send({
        baseFilterId: base.id,
        notify: false,
        values: {
          statuses: ['decided'],
          dates: [
            { kind: 'weekend' },
            { kind: 'range', from: '2027-07-01', to: '2027-07-08' },
          ],
        },
      })
      .expect(200);

    expect(response.body.baseFilterId).toBe(base.id);
    expect(response.body.values.statuses).toEqual(['decided']);
    expect(response.body.values.dates).toHaveLength(2);

    // Второй запрос — «другое устройство»: состояние то же, без памяти клиента.
    const again = await myState();
    expect(again.baseFilterId).toBe(base.id);
    expect(again.values.statuses).toEqual(['decided']);
  });

  it('текущий фильтр не может ссылаться на чужой шаблон', async () => {
    const strangerList = await request(app.getHttpServer())
      .get('/api/trip-filters')
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(200);

    const response = await request(app.getHttpServer())
      .put('/api/trip-filters/current')
      .set('Authorization', `Bearer ${token}`)
      .send({ baseFilterId: strangerList.body.filters[0].id, values: {} })
      .expect(400);

    expect(response.body.message).toContain('Исходный шаблон');
  });

  it('мусор в текущем фильтре — 400 с русским текстом', async () => {
    const response = await request(app.getHttpServer())
      .put('/api/trip-filters/current')
      .set('Authorization', `Bearer ${token}`)
      .send({ baseFilterId: null, values: { statuses: ['going'] } })
      .expect(400);

    expect(response.body.message).toContain('готовность');
  });

  it('имя уникально без учёта регистра', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'следующие ВЫХОДНЫЕ', values: {} })
      .expect(400);

    expect(response.body.message).toContain('уже есть');
  });

  it('шаблон правится: имя, значения, флаг уведомлений', async () => {
    const filters = await myFilters();
    const target = filters.find((filter) => filter.name === 'Выходные без ночёвки')!;

    const response = await request(app.getHttpServer())
      .patch(`/api/trip-filters/${target.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Летние выходные',
        notify: false,
        values: { isCommercial: false, dates: [{ kind: 'range', from: '2027-07-01', to: '2027-07-08' }] },
      })
      .expect(200);

    expect(response.body.name).toBe('Летние выходные');
    expect(response.body.notify).toBe(false);
    expect(response.body.values.interestingUserIds).toEqual([]);
    expect(response.body.interestingUsers).toEqual([]);
  });

  it('мусор в значениях — 400 с русским текстом', async () => {
    const badStatus = await request(app.getHttpServer())
      .post('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Плохая готовность', values: { statuses: ['going'] } })
      .expect(400);
    expect(badStatus.body.message).toContain('готовность');

    const badDate = await request(app.getHttpServer())
      .post('/api/trip-filters')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Плохая дата',
        values: { dates: [{ kind: 'range', from: '2027-02-31', to: '2027-03-02' }] },
      })
      .expect(400);
    expect(badDate.body.message).toContain('несуществующую');
  });

  it('удаление шаблона оставляет текущий фильтр без исходника', async () => {
    const before = await myState();
    expect(before.baseFilterId).toBeTruthy();

    await request(app.getHttpServer())
      .delete(`/api/trip-filters/${before.baseFilterId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const after = await myState();
    // Значения не потеряны, но исходного шаблона больше нет.
    expect(after.baseFilterId).toBeNull();
    expect(after.values.statuses).toEqual(['decided']);
  });

  it('чужие шаблоны не видны и не правятся', async () => {
    const filters = await myFilters();
    const target = filters[0];

    const strangerList = await request(app.getHttpServer())
      .get('/api/trip-filters')
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(200);

    // У постороннего свой «Следующие выходные», а не чужой список.
    expect(strangerList.body.filters).toHaveLength(1);
    expect(strangerList.body.filters[0].id).not.toBe(target.id);

    await request(app.getHttpServer())
      .patch(`/api/trip-filters/${target.id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ name: 'Захват' })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/trip-filters/${target.id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
  });

  it('шаблон удаляется, в том числе шаблон по умолчанию', async () => {
    const filters = await myFilters();

    for (const filter of filters) {
      await request(app.getHttpServer())
        .delete(`/api/trip-filters/${filter.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);
    }

    expect(await myFilters()).toEqual([]);
  });
});

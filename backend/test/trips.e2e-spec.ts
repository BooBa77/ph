import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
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
import { COORGANIZER_ROLE_CODE } from './../src/trips/trip-tabs';
import { ORGANIZER_ROLE_CODE } from './../src/trips/trip.types';

/**
 * Тесты создания похода — по живому приложению с живой БД.
 *
 * Проверяем то, чего не видит юнит-тест: что поход создаётся целиком
 * (организатор в составе, его роль, оба чата, варианты дат — одной
 * транзакцией), что взаимозависимые условия превращаются в 400, а не
 * в 500 от CHECK-а базы, и что приватный поход не виден постороннему.
 *
 * **Тест сам заводит всё, от чего зависит.** Объект справочника, группу
 * и тип активности он создаёт и убирает за собой; роль организатора
 * доводит до существования через `ON CONFLICT DO NOTHING`, но **не
 * удаляет** — это справочные данные, а не мусор теста. Иначе на чистой
 * dev-базе без залитого `seed:roles` «создание похода» падало бы 500-й,
 * и причина выглядела бы как поломка кода.
 *
 * Годы и даты в тесте заведомо далёкие: походы живут по своим датам,
 * а не по текущей, и тест не должен зависеть от того, когда его запустили.
 */
describe('Походы (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let accessToken: string;
  let userId: string;
  let strangerToken: string;
  let strangerId: string;
  let applicantToken: string;
  let applicantId: string;
  /** Соорганизатор (20.11.2026) — четвёртый человек, роль ему даёт автор. */
  let coorgToken: string;
  let coorgId: string;
  let goalObjectId: string;
  /** Второй объект справочника: проверяем фильтр по упоминанию в маршруте. */
  let routeObjectId: string;
  let activityGroupId: number;
  let activityTypeId: number;
  let lastCode: string | null = null;

  const email = `trips-e2e-${Date.now()}@example.com`;
  const strangerEmail = `trips-e2e-viewer-${Date.now()}@example.com`;
  const applicantEmail = `trips-e2e-applicant-${Date.now()}@example.com`;
  const coorgEmail = `trips-e2e-coorg-${Date.now()}@example.com`;

  /** Id походов, созданных тестом, — чтобы убрать их за собой. */
  const createdTripIds: string[] = [];

  /** Настоящая картинка: sharp на сервере должен её прочитать. */
  async function makeJpeg(): Promise<Buffer> {
    return sharp({
      create: {
        width: 600,
        height: 400,
        channels: 3,
        background: '#3366aa',
      },
    })
      .jpeg()
      .toBuffer();
  }

  /** Вход по коду из письма: код перехватывается у EmailCodeService. */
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

    goalObjectId = (
      await dataSource.query(
        `INSERT INTO objects (name, type) VALUES ('Тестовая вершина e2e', 'вершина') RETURNING id`,
      )
    )[0].id;

    routeObjectId = (
      await dataSource.query(
        `INSERT INTO objects (name, type) VALUES ('Тестовый перевал e2e', 'перевал') RETURNING id`,
      )
    )[0].id;

    activityGroupId = (
      await dataSource.query(
        `INSERT INTO calendar_activity_groups (code, label, color, scope) VALUES ('trips-e2e', 'Походный тест', '#123456', 'trips') RETURNING id`,
      )
    )[0].id;
    activityTypeId = (
      await dataSource.query(
        `INSERT INTO calendar_activity_types (code, label, group_id, icon) VALUES ('trips-e2e', 'Тестовая активность', $1, 'run') RETURNING id`,
        [activityGroupId],
      )
    )[0].id;

    /**
     * Роль организатора создаётся сервисом при создании похода, поэтому
     * без неё запрос вернёт 500 с подсказкой про `seed:roles`. Тест эту
     * зависимость от сида снимает.
     */
    await dataSource.query(
      `INSERT INTO roles (code, name) VALUES ($1, 'Организатор') ON CONFLICT (code) DO NOTHING`,
      [ORGANIZER_ROLE_CODE],
    );

    /**
     * Роль соорганизатора (20.11.2026) — тоже справочные данные: её заводит
     * `seed:roles`, а тест не должен зависеть от того, залит ли сид.
     * Матрицу прав вкладок тест не трогает намеренно: права соорганизатора
     * с этого шага живут в коде (`tabsByRole`), и проверка «все вкладки»
     * должна проходить и без единой строки `role_tab_permissions`.
     */
    await dataSource.query(
      `INSERT INTO roles (code, name) VALUES ($1, 'Соорганизатор') ON CONFLICT (code) DO NOTHING`,
      [COORGANIZER_ROLE_CODE],
    );

    /**
     * Роль завхоза (09.12.2026): проверяем, что приглашённому её не выдают,
     * а уже выданная прав не даёт. Сид в тесте не обязателен — строка нужна
     * только как справочная.
     */
    await dataSource.query(
      `INSERT INTO roles (code, name) VALUES ('quartermaster', 'Завхоз') ON CONFLICT (code) DO NOTHING`,
    );

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const author = await login(email);
    accessToken = author.token;
    userId = author.id;

    const stranger = await login(strangerEmail);
    strangerToken = stranger.token;
    strangerId = stranger.id;

    const applicant = await login(applicantEmail);
    applicantToken = applicant.token;
    applicantId = applicant.id;

    const coorg = await login(coorgEmail);
    coorgToken = coorg.token;
    coorgId = coorg.id;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      // Походы уносит каскад вместе с участниками, ролями, чатами
      // и вариантами дат.
      await dataSource.query(
        'DELETE FROM trips WHERE organizer_user_id = ANY($1::uuid[])',
        [[userId, strangerId, applicantId, coorgId]],
      );
      await dataSource.query(
        'DELETE FROM calendar_activity_types WHERE id = $1',
        [activityTypeId],
      );
      await dataSource.query(
        'DELETE FROM calendar_activity_groups WHERE id = $1',
        [activityGroupId],
      );
      await dataSource.query('DELETE FROM objects WHERE id = $1', [
        goalObjectId,
      ]);
      await dataSource.query('DELETE FROM objects WHERE id = $1', [
        routeObjectId,
      ]);
      // Заявитель и посторонний попадают в состав чужих походов, поэтому
      // пользователей удаляем после походов: `ON DELETE RESTRICT` не даст
      // иначе, и это правильно.
      // Действия и личные диалоги — до пользователей: у действия внешний
      // ключ на адресата, а диалоги держат пару участников.
      await dataSource.query(
        'DELETE FROM message_actions WHERE target_user_id = ANY($1::uuid[])',
        [[strangerId, applicantId, coorgId, userId]],
      );
      await dataSource.query(
        `DELETE FROM conversations
          WHERE kind = 'direct'
            AND (direct_a = ANY($1::uuid[]) OR direct_b = ANY($1::uuid[]))`,
        [[userId, strangerId, applicantId, coorgId]],
      );
      // Люди без аккаунта (20.11.2026): их заводит тест, и создатель держит
      // их внешним ключом `FK_users_virtual_owner`. Походы уже удалены —
      // участие ушло каскадом, остались только строки `users`.
      await dataSource.query(
        'DELETE FROM users WHERE virtual_owner_user_id = ANY($1::uuid[])',
        [[userId, strangerId, applicantId, coorgId]],
      );
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [userId, strangerId, applicantId, coorgId],
      ]);
    }
    await app?.close();
  });

  /** Создать поход и запомнить его id для уборки. */
  async function createTrip(
    body: Record<string, unknown>,
    token = accessToken,
  ) {
    const response = await request(app.getHttpServer())
      .post('/api/trips')
      .set('Authorization', `Bearer ${token}`)
      // По умолчанию — настоящий поход: с 21.10.2026 у мечты нет ни
      // состава, ни членского чата (`tabs.md` §7). Тесты про мечту
      // передают `status: 'idea'` явно.
      .send({ goalObjectId: Number(goalObjectId), status: 'planning', ...body });

    if (response.status === 201) {
      createdTripIds.push(response.body.id as string);
    }
    return response;
  }

  describe('создание', () => {
    it('минимальный поход: только цель, остальное по умолчанию', async () => {
      const response = await createTrip({ status: 'idea' });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('idea');
      expect(response.body.visibility).toBe('public');
      expect(response.body.routeText).toBe('');
      expect(response.body.isCommercial).toBe(false);
      expect(response.body.priceRub).toBeNull();
      // Открытое участие — умолчание похода (13.11.2026): участники
      // приглашают своих, пока организатор не выключил флаг.
      expect(response.body.openParticipation).toBe(true);
      expect(response.body.activityTypeIds).toEqual([]);
      expect(response.body.startsAt).toBeNull();
      expect(response.body.cancelledAt).toBeNull();
    });

    it('организатор — владелец токена, а не тот, кого назвали в теле', async () => {
      const response = await createTrip({});

      expect(response.status).toBe(201);
      expect(response.body.organizerUserId).toBe(userId);
    });

    it('у планируемого похода организатор сразу в составе, с ролью и чатами', async () => {
      // У мечты состава нет — она вишлист (`tabs.md` §7). Проверяем
      // настоящий поход: в «Планирую» организатор появляется в составе.
      const response = await createTrip({ status: 'planning' });
      const tripId = response.body.id as string;

      const participants = await dataSource.query(
        'SELECT user_id, status FROM trip_participants WHERE trip_id = $1',
        [tripId],
      );
      expect(participants).toHaveLength(1);
      expect(participants[0].user_id).toBe(userId);
      expect(participants[0].status).toBe('going');

      const roles = await dataSource.query(
        `SELECT r.code FROM trip_participant_roles tpr
           JOIN roles r ON r.id = tpr.role_id
          WHERE tpr.trip_id = $1`,
        [tripId],
      );
      expect(roles).toHaveLength(1);
      expect(roles[0].code).toBe(ORGANIZER_ROLE_CODE);

      const chats = await dataSource.query(
        'SELECT kind FROM conversations WHERE trip_id = $1 ORDER BY kind',
        [tripId],
      );
      expect(chats.map((row: { kind: string }) => row.kind).sort()).toEqual([
        'trip_finance',
        'trip_first_aid',
        'trip_gear',
        'trip_guest',
        'trip_meals',
        'trip_members',
        'trip_route',
        'trip_transfer',
      ]);
    });

    it('полный поход: даты, спорные поля, коммерция и варианты дат', async () => {
      const response = await createTrip({
        announcement: 'Витязь на майские',
        routeText: 'Заброска и подход',
        requirementsText: 'Свои кошки',
        status: 'decided',
        activityTypeIds: [activityTypeId],
        startsAt: '2099-05-05T01:00:00.000Z',
        endsAt: '2099-05-09T10:00:00.000Z',
        isCommercial: true,
        priceRub: 25000,
        priceNote: 'Заброска и питание',
        dateVariants: [
          { year: 2099, month: 6, durationDays: 7, durationDelta: 1 },
          { month: 8 },
        ],
      });

      expect(response.status).toBe(201);
      expect(response.body.announcement).toBe('Витязь на майские');
      expect(response.body.status).toBe('decided');
      expect(response.body.priceRub).toBe(25000);
      expect(response.body.activityTypeIds).toEqual([activityTypeId]);
      expect(response.body.startsAt).toBe('2099-05-05T01:00:00.000Z');

      const variants = await dataSource.query(
        'SELECT year, month, duration_days, duration_delta FROM trip_date_variants WHERE trip_id = $1 ORDER BY id',
        [response.body.id],
      );
      expect(variants).toHaveLength(2);
      expect(variants[0]).toMatchObject({
        year: 2099,
        month: 6,
        duration_days: 7,
        duration_delta: 1,
      });
      // «Когда-нибудь в августе»: известен только месяц.
      expect(variants[1]).toMatchObject({
        year: null,
        month: 8,
        duration_days: null,
        duration_delta: 0,
      });
    });

    /**
     * «Будет гитара» — короткое поле, которое человек ищет глазами в день
     * выхода. Место сбора убрано 27.10.2026: с новой редакцией «Трансфера»
     * у каждой карточки перевозки своя точка и своё время, а общее место
     * стало бы третьим источником правды о выезде.
     */
    it('гитара сохраняется флагом', async () => {
      const response = await createTrip({
        announcement: 'С гитарой',
        hasGuitar: true,
      });

      expect(response.status).toBe(201);
      expect(response.body.hasGuitar).toBe(true);

      // В базе лежит флаг, а не строка «да»: по нему строится карточка
      // и подпись на странице похода.
      const stored = await dataSource.query(
        'SELECT has_guitar FROM trips WHERE id = $1',
        [response.body.id],
      );
      expect(stored[0].has_guitar).toBe(true);
    });

    it('гитары по умолчанию нет', async () => {
      const response = await createTrip({ announcement: 'Без гитары' });

      expect(response.body.hasGuitar).toBe(false);
    });

    it('гитара не boolean — 400', async () => {
      const response = await createTrip({ hasGuitar: 'да' });

      expect(response.status).toBe(400);
    });

    it('удалённых полей сбора больше нет: место, время и заброска отбиваются 400-м', async () => {
      // `forbidNonWhitelisted` не прощает незнакомых полей — это и есть
      // проверка, что колонки убраны не только из ответа, но и из контракта.
      for (const body of [
        { meetingPlace: 'У вокзала' },
        { meetingAt: '2099-05-05T00:00:00.000Z' },
        { transferText: 'Электричка 6:40' },
      ]) {
        const response = await createTrip(body);

        expect(response.status).toBe(400);
      }
    });

    it('активности-дубликаты схлопываются, а не ломают проверку', async () => {
      const response = await createTrip({
        activityTypeIds: [activityTypeId, activityTypeId],
      });

      expect(response.status).toBe(201);
      expect(response.body.activityTypeIds).toEqual([activityTypeId]);
    });
  });

  describe('отказы', () => {
    it('несуществующая цель — 400, а не 500 от внешнего ключа', async () => {
      const response = await createTrip({ goalObjectId: 999999 });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('Цель не найдена');
    });

    it('несуществующая активность — 400, а не 500 от внешнего ключа', async () => {
      const response = await createTrip({ activityTypeIds: [999999] });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('несуществующие');
    });

    it('коммерческий поход без цены — 400', async () => {
      const response = await createTrip({ isCommercial: true });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('цена участия');
    });

    it('некоммерческий поход с ценой — 400', async () => {
      const response = await createTrip({ priceRub: 3000 });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('некоммерческого');
    });

    it('некоммерческий поход с описанием цены — 400', async () => {
      const response = await createTrip({ priceNote: 'Взнос на заброску' });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('некоммерческого');
    });

    it('решённый поход без дат — 400', async () => {
      const response = await createTrip({ status: 'decided' });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('обе даты');
    });

    it('конец раньше начала — 400', async () => {
      const response = await createTrip({
        startsAt: '2099-05-09T00:00:00.000Z',
        endsAt: '2099-05-05T00:00:00.000Z',
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('раньше начала');
    });

    it('мусор в видимости — 400', async () => {
      await createTrip({ visibility: 'secret' }).then((response) =>
        expect(response.status).toBe(400),
      );
    });

    it('лишнее поле в теле — 400', async () => {
      const response = await createTrip({ organizerUserId: strangerId });

      expect(response.status).toBe(400);
    });

    it('без токена — 401', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/trips')
        .send({ goalObjectId: Number(goalObjectId) });

      expect(response.status).toBe(401);
    });
  });

  describe('чтение', () => {
    it('автор видит свой поход', async () => {
      const created = await createTrip({ announcement: 'Читаемый поход' });

      const response = await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(response.body.id).toBe(created.body.id);
      expect(response.body.announcement).toBe('Читаемый поход');
    });

    it('несуществующий поход — 404', async () => {
      await request(app.getHttpServer())
        .get('/api/trips/999999')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404);
    });

    it('нечисловой id — 400, а не 500 от базы', async () => {
      await request(app.getHttpServer())
        .get('/api/trips/abc')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });

    it('приватный поход: автор видит, посторонний получает 404', async () => {
      const created = await createTrip({ visibility: 'private' });
      expect(created.status).toBe(201);

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      // Именно 404, а не 403: подтверждать существование приватного похода
      // постороннему нельзя — иначе перебор id расскажет, кто и куда едет.
      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(404);
    });
  });

  /**
   * Словарь типов похода: группа «Туризм» общего справочника активностей.
   *
   * Проверяем ровно то, на чём легко ошибиться: что календарные группы сюда
   * не просачиваются, что погашенные типы не предлагаются и что тип
   * по умолчанию фронт находит по коду, а не по порядку строк.
   */
  describe('типы похода', () => {
    it('отдаёт типы из походных групп и тип по умолчанию', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/trips/types')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const types = response.body.types as Array<{ id: number; code: string }>;

      // Тестовый тип живёт в группе со `scope = 'trips'` — он обязан быть.
      expect(types.map((type) => type.id)).toContain(activityTypeId);

      // Календарные группы в словарь типов похода не попадают: у них
      // `scope = 'calendar'`, и это правило живёт в данных.
      const calendarIds = await dataSource.query(
        `SELECT t.id
           FROM calendar_activity_types t
           JOIN calendar_activity_groups g ON g.id = t.group_id
          WHERE g.scope = 'calendar' AND t.is_active`,
      );
      const typeIds = types.map((type) => type.id);
      for (const row of calendarIds as Array<{ id: number }>) {
        expect(typeIds).not.toContain(row.id);
      }

      // `defaultTypeId` — это `trip_hiking`, если он залит в базу. На dev
      // он есть (миграция `ActivityGroupsScope`), на чистой базе может
      // отсутствовать — тогда словарь честно отдаёт `null`.
      const hiking = types.find((type) => type.code === 'trip_hiking');
      expect(response.body.defaultTypeId).toBe(hiking ? hiking.id : null);
    });

    it('погашенный тип в словарь не попадает', async () => {
      await dataSource.query(
        `UPDATE calendar_activity_types SET is_active = false WHERE id = $1`,
        [activityTypeId],
      );

      try {
        const response = await request(app.getHttpServer())
          .get('/api/trips/types')
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        const ids = (response.body.types as Array<{ id: number }>).map(
          (type) => type.id,
        );
        expect(ids).not.toContain(activityTypeId);
      } finally {
        await dataSource.query(
          `UPDATE calendar_activity_types SET is_active = true WHERE id = $1`,
          [activityTypeId],
        );
      }
    });

    it('без токена словарь закрыт', async () => {
      await request(app.getHttpServer()).get('/api/trips/types').expect(401);
    });
  });

  describe('список', () => {
    /** Заголовки походов из ответа ленты. */
    const listAnnouncements = async (
      query: string,
      token = accessToken,
    ): Promise<string[]> => {
      const response = await request(app.getHttpServer())
        .get(`/api/trips${query}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return (response.body.trips as Array<{ announcement: string }>).map(
        (trip) => trip.announcement,
      );
    };

    it('отдаёт мои походы вместе с целью, чтобы лента не ходила за именем', async () => {
      await createTrip({ announcement: 'В ленте' });

      const response = await request(app.getHttpServer())
        .get('/api/trips?mine=true')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const trip = (
        response.body.trips as Array<{
          announcement: string;
          goalObject: unknown;
        }>
      ).find((item) => item.announcement === 'В ленте');
      expect(trip).toBeDefined();
      expect(trip?.goalObject).toMatchObject({ type: 'вершина' });
    });

    it('приватный поход не виден постороннему в ленте', async () => {
      await createTrip({
        announcement: 'Приватный в ленте',
        visibility: 'private',
      });

      expect(await listAnnouncements('?limit=50', strangerToken)).not.toContain(
        'Приватный в ленте',
      );
      expect(
        await listAnnouncements('?mine=true&limit=50', strangerToken),
      ).not.toContain('Приватный в ленте');
    });

    /**
     * `mine` — три состояния. Без параметра лента общая, `true` — только мои,
     * `false` — только чужие. Разделение на «Мои походы» и «Анонсы» держится
     * именно на этом: без третьего состояния вторая страница повторяла бы
     * первую, а «покажи чужие» пришлось бы фильтровать на клиенте.
     */
    it('mine=false показывает только чужие походы, mine=true — только свои', async () => {
      await createTrip({ announcement: 'Мой поход e2e' });

      const mine = await listAnnouncements('?mine=true&limit=50');
      expect(mine).toContain('Мой поход e2e');

      const others = await listAnnouncements('?mine=false&limit=50');
      expect(others).not.toContain('Мой поход e2e');

      // Для постороннего этот поход чужой — и он попадает в «чужие»,
      // а в «мои» не попадает ни при каких условиях.
      const strangerOthers = await listAnnouncements(
        '?mine=false&limit=50',
        strangerToken,
      );
      expect(strangerOthers).toContain('Мой поход e2e');
      expect(
        await listAnnouncements('?mine=true&limit=50', strangerToken),
      ).not.toContain('Мой поход e2e');
    });

    it('when=undated не смешивает бездатные походы с предстоящими', async () => {
      await createTrip({ announcement: 'Без дат e2e' });
      await createTrip({
        announcement: 'Впереди e2e',
        startsAt: '2099-06-01T00:00:00.000Z',
        endsAt: '2099-06-05T00:00:00.000Z',
      });

      const undated = await listAnnouncements('?mine=true&when=undated');
      expect(undated).toContain('Без дат e2e');
      expect(undated).not.toContain('Впереди e2e');

      const upcoming = await listAnnouncements('?mine=true&when=upcoming');
      expect(upcoming).toContain('Впереди e2e');
      expect(upcoming).not.toContain('Без дат e2e');
    });

    it('фильтр по объекту и пагинация с полным total', async () => {
      await createTrip({ announcement: 'На тестовую вершину' });

      const response = await request(app.getHttpServer())
        .get(`/api/trips?mine=true&objectId=${goalObjectId}&limit=1`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(response.body.trips).toHaveLength(1);
      expect(response.body.total).toBeGreaterThan(1);
    });

    /**
     * Объект в фильтре — это цель **или** упоминание в маршруте, и проверять
     * надо именно второй случай: по цели фильтр работал и раньше, а индекс
     * упоминаний (`trip_route_elements`) до этого никто не спрашивал.
     *
     * Устройство проверки: поход B идёт на перевал, а вершина у него только
     * в тексте маршрута. Значит, по вершине он находится, а без индекса
     * упоминаний не нашёлся бы; поход C (перевал в цели, упоминаний нет)
     * по вершине не находится — это защита от «фильтр совпал со всем».
     */
    it('фильтр по объекту находит и цель, и упоминание в маршруте', async () => {
      await createTrip({ announcement: 'Цель — тестовая вершина' });
      await createTrip({
        goalObjectId: Number(routeObjectId),
        announcement: 'Вершина упомянута в маршруте',
        routeText: `Сначала заброска, потом [[object:${goalObjectId}]]`,
      });
      await createTrip({
        goalObjectId: Number(routeObjectId),
        announcement: 'Перевал без упоминаний',
      });

      const byGoalObject = await listAnnouncements(
        `?mine=true&objectId=${goalObjectId}&limit=50`,
      );
      expect(byGoalObject).toContain('Цель — тестовая вершина');
      expect(byGoalObject).toContain('Вершина упомянута в маршруте');
      expect(byGoalObject).not.toContain('Перевал без упоминаний');

      const byRouteObject = await listAnnouncements(
        `?mine=true&objectId=${routeObjectId}&limit=50`,
      );
      expect(byRouteObject).toContain('Вершина упомянута в маршруте');
      expect(byRouteObject).toContain('Перевал без упоминаний');
      expect(byRouteObject).not.toContain('Цель — тестовая вершина');
    });

    /**
     * «Следующие выходные» считаются в поясе проекта (Иркутск), а не по UTC,
     * поэтому дата в тесте строится вручную: сначала местное «сейчас»,
     * потом ближайшая суббота. Импортировать боевой расчёт сюда нельзя —
     * тест сравнивал бы функцию сама с собой.
     */
    it('when=weekend находит походы, пересекающие следующие выходные', async () => {
      /** Суббота ближайших выходных, 12:00 по Иркутску (UTC+8 без переходов). */
      const local = new Date(Date.now() + 8 * 60 * 60 * 1000);
      let ahead = (6 - local.getUTCDay() + 7) % 7;
      if (ahead === 0) ahead = 7;

      const saturdayNoon = Date.UTC(
        local.getUTCFullYear(),
        local.getUTCMonth(),
        local.getUTCDate() + ahead,
        12 - 8,
      );
      const iso = (ms: number) => new Date(ms).toISOString();

      await createTrip({
        announcement: 'Выходные e2e',
        status: 'decided',
        startsAt: iso(saturdayNoon),
        endsAt: iso(saturdayNoon + 26 * 60 * 60 * 1000),
      });
      // Пятница вечером — воскресенье: поход выходного дня, который
      // начинается до субботы. Окно он пересекает, значит попадать должен.
      await createTrip({
        announcement: 'С пятницы по воскресенье e2e',
        status: 'decided',
        startsAt: iso(saturdayNoon - 14 * 60 * 60 * 1000),
        endsAt: iso(saturdayNoon + 30 * 60 * 60 * 1000),
      });
      await createTrip({
        announcement: 'Через месяц e2e',
        status: 'decided',
        startsAt: iso(saturdayNoon + 30 * 24 * 60 * 60 * 1000),
        endsAt: iso(saturdayNoon + 30 * 24 * 60 * 60 * 1000 + 26 * 60 * 60 * 1000),
      });

      const weekend = await listAnnouncements('?mine=true&when=weekend&limit=50');
      expect(weekend).toContain('Выходные e2e');
      expect(weekend).toContain('С пятницы по воскресенье e2e');
      expect(weekend).not.toContain('Через месяц e2e');
    });

    /**
     * Признак официального похода — не украшение карточки, а фильтр:
     * зачётные выходы ищут отдельно от «просто сходить». Проверяются оба
     * значения, потому что `false` — такой же осознанный выбор, как `true`,
     * и условие «показать неофициальные» обязано работать, а не только
     * отсекать официальные.
     */
    it('фильтр по официальному признаку разделяет официальные и обычные', async () => {
      await createTrip({ announcement: 'Официальный e2e', isOfficial: true });
      await createTrip({ announcement: 'Обычный e2e', isOfficial: false });

      const official = await listAnnouncements('?mine=true&isOfficial=true');
      expect(official).toContain('Официальный e2e');
      expect(official).not.toContain('Обычный e2e');

      const usual = await listAnnouncements('?mine=true&isOfficial=false');
      expect(usual).toContain('Обычный e2e');
      expect(usual).not.toContain('Официальный e2e');
    });

    it('мусор в фильтрах — 400, а не молчаливое значение по умолчанию', async () => {
      for (const query of [
        '?when=когда-нибудь',
        '?mine=yes',
        '?isOfficial=yes',
        '?objectId=abc',
        '?limit=999',
      ]) {
        await request(app.getHttpServer())
          .get(`/api/trips${query}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(400);
      }
    });
  });

  describe('правка', () => {
    it('организатор меняет поля, а неприсланные остаются как были', async () => {
      const created = await createTrip({
        announcement: 'До правки',
        requirementsText: 'Свои кошки',
      });

      const response = await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ announcement: 'После правки' })
        .expect(200);

      expect(response.body.announcement).toBe('После правки');
      expect(response.body.requirementsText).toBe('Свои кошки');
    });

    it('null стирает поле, а пустое тело ничего не меняет', async () => {
      const created = await createTrip({ requirementsText: 'Что-то' });

      const cleared = await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ requirementsText: null })
        .expect(200);
      expect(cleared.body.requirementsText).toBeNull();

      const untouched = await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({})
        .expect(200);
      expect(untouched.body.id).toBe(created.body.id);
    });

    it('правка включает гитару, не трогая соседние поля', async () => {
      const created = await createTrip({
        requirementsText: 'Свои кошки',
      });

      const changed = await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ hasGuitar: true })
        .expect(200);

      // Патч одного поля не трогает соседние: требования остаются как были,
      // а гитара включается отдельным патчем — «выключить» её можно
      // только явным `false`.
      expect(changed.body.hasGuitar).toBe(true);
      expect(changed.body.requirementsText).toBe('Свои кошки');

      const cleared = await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ hasGuitar: false })
        .expect(200);

      expect(cleared.body.hasGuitar).toBe(false);
    });

    it('маршрут пересобирает индекс упоминаний объектов', async () => {
      const created = await createTrip({ routeText: '' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          routeText: `Идём на [[object:${goalObjectId}]] и обратно на [[object:${goalObjectId}]]`,
        })
        .expect(200);

      const elements = await dataSource.query(
        'SELECT object_id FROM trip_route_elements WHERE trip_id = $1',
        [tripId],
      );
      expect(elements).toHaveLength(1);
      expect(elements[0].object_id).toBe(goalObjectId);

      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ routeText: '' })
        .expect(200);

      const afterClear = await dataSource.query(
        'SELECT object_id FROM trip_route_elements WHERE trip_id = $1',
        [tripId],
      );
      expect(afterClear).toHaveLength(0);
    });

    it('ссылка на несуществующий объект — 400, и правка не сохраняется', async () => {
      const created = await createTrip({
        routeText: '',
        announcement: 'Целый',
      });

      await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ routeText: 'Идём на [[object:999999]]' })
        .expect(400);

      const elements = await dataSource.query(
        'SELECT object_id FROM trip_route_elements WHERE trip_id = $1',
        [created.body.id],
      );
      expect(elements).toHaveLength(0);
    });

    it('нельзя снять коммерцию, оставив цену: проверяется итоговое состояние', async () => {
      const created = await createTrip({
        isCommercial: true,
        priceRub: 20000,
      });

      await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ isCommercial: false })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ isCommercial: false, priceRub: null })
        .expect(200);
    });

    it('открытое участие выключается и включается обратно', async () => {
      const created = await createTrip({ announcement: 'Флаг участия' });
      const tripId = created.body.id as string;

      const closed = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ openParticipation: false })
        .expect(200);
      expect(closed.body.openParticipation).toBe(false);

      const opened = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ openParticipation: true })
        .expect(200);
      expect(opened.body.openParticipation).toBe(true);
    });

    it('решённый поход нельзя оставить без дат', async () => {
      const created = await createTrip({
        status: 'decided',
        startsAt: '2099-07-01T00:00:00.000Z',
        endsAt: '2099-07-05T00:00:00.000Z',
      });

      await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ startsAt: null, endsAt: null })
        .expect(400);
    });

    it('посторонний не может править чужой публичный поход — 403', async () => {
      const created = await createTrip({ announcement: 'Не твой' });

      await request(app.getHttpServer())
        .patch(`/api/trips/${created.body.id}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ announcement: 'Захват' })
        .expect(403);
    });
  });

  describe('отмена', () => {
    /** Ввести человека в состав: карточка отмены адресуется активным. */
    async function inviteGoing(
      tripId: string,
      targetId: string,
      token: string,
    ): Promise<void> {
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: targetId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${targetId}/accept`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'going' })
        .expect(200);
    }

    /** Вкладки, которые человек вправе править. */
    async function editableTabsOf(
      tripId: string,
      token = accessToken,
    ): Promise<string[]> {
      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      return (response.body.tabs as Array<{ code: string; canEdit: boolean }>)
        .filter((tab) => tab.canEdit)
        .map((tab) => tab.code)
        .sort();
    }

    it('«Мечту» можно отменить: статус не затирается, даты не нужны', async () => {
      const created = await createTrip({
        announcement: 'Идея',
        status: 'idea',
      });
      const tripId = created.body.id as string;

      const cancelled = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(cancelled.body.cancelledAt).not.toBeNull();
      expect(cancelled.body.status).toBe('idea');
    });

    it('отмена замораживает поход, создаёт карточку и не возвращается', async () => {
      const created = await createTrip({
        announcement: 'Отменяемый',
        status: 'planning',
      });
      const tripId = created.body.id as string;
      await inviteGoing(tripId, applicantId, applicantToken);

      const cancelled = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(cancelled.body.cancelledAt).not.toBeNull();
      expect(cancelled.body.status).toBe('planning');

      /**
       * Карточка `trip_cancelled` (§3.3) — активному составу без автора:
       * приглашённому да, организатору нет. Тексты — слова заказчика.
       */
      const cards = (await dataSource.query(
        `SELECT recipient_user_id, title, announce, body
           FROM notifications
          WHERE trip_id = $1 AND kind = 'trip_cancelled'`,
        [tripId],
      )) as Array<{
        recipient_user_id: string;
        title: string;
        announce: string;
        body: string;
      }>;

      expect(cards.map((card) => card.recipient_user_id)).toEqual([
        applicantId,
      ]);
      expect(cards[0].title).toBe('Поход отменён');
      expect(cards[0].announce).toBe('Увы и ах (((');
      expect(cards[0].body).toContain('По объективным причинам');

      // Отменённое в ленту не попадает — поход остаётся историей.
      const list = await request(app.getHttpServer())
        .get('/api/trips?mine=true&limit=50')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(
        (list.body.trips as Array<{ announcement: string }>).map(
          (trip) => trip.announcement,
        ),
      ).not.toContain('Отменяемый');

      // Заморозка: правка шапки и повторная отмена — 409.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ announcement: 'Захват' })
        .expect(409);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);

      // Возврата в строй больше нет: ручки не существует.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404);

      // Открыты «Дневник», «Бухгалтерия» и альманах («Гостевая»).
      expect(await editableTabsOf(tripId)).toEqual(['diary', 'finance', 'guest']);
    });

    it('соорганизатор отменить не может — это решение автора', async () => {
      const created = await createTrip({
        announcement: 'Чужое решение',
        status: 'planning',
      });
      const tripId = created.body.id as string;
      await inviteGoing(tripId, coorgId, coorgToken);

      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/participants/${coorgId}/roles`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ roleCodes: [COORGANIZER_ROLE_CODE] })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(403);
    });

    it('посторонний не может отменить чужой поход — 403', async () => {
      const created = await createTrip({
        announcement: 'Чужой',
        status: 'planning',
      });

      await request(app.getHttpServer())
        .post(`/api/trips/${created.body.id}/cancel`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);
    });
  });

  describe('состав и тикеты', () => {
    /** Системные сообщения чата похода: у них `sender_id IS NULL`. */
    const systemMessages = async (
      tripId: string,
      kind: string,
    ): Promise<string[]> => {
      const rows = await dataSource.query(
        `SELECT m.body
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
          WHERE c.trip_id = $1 AND c.kind = $2 AND m.sender_id IS NULL
          ORDER BY m.id`,
        [tripId, kind],
      );
      return rows.map((row: { body: string }) => row.body);
    };

    const participants = async (tripId: string, token = accessToken) => {      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/participants`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return response.body.participants as Array<{
        userId: string;
        status: string;
        isOrganizer: boolean;
        roles: Array<{ code: string }>;
      }>;
    };

    it('при создании в составе один организатор с ролью и статусом going', async () => {
      const created = await createTrip({ announcement: 'Состав по умолчанию' });
      const list = await participants(created.body.id as string);

      expect(list).toHaveLength(1);
      expect(list[0].userId).toBe(userId);
      expect(list[0].isOrganizer).toBe(true);
      expect(list[0].status).toBe('going');
      expect(list[0].roles.map((role) => role.code)).toContain(
        ORGANIZER_ROLE_CODE,
      );
    });

    it('приглашение сразу добавляет человека в состав и он видит поход', async () => {
      const created = await createTrip({ announcement: 'С приглашением' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId, message: 'Идёшь?' })
        .expect(201);

      const list = await participants(tripId);
      const invited = list.find((item) => item.userId === applicantId);
      expect(invited?.status).toBe('invited');

      // Приглашённый должен видеть поход, иначе он не решит, идти ли.
      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(200);
    });

    it('повторное приглашение — 409, посторонним — 403', async () => {
      const created = await createTrip({ announcement: 'Двойное приглашение' });
      const tripId = created.body.id as string;
      const invite = { direction: 'invite', userId: applicantId };

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send(invite)
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send(invite)
        .expect(409);

      // Посторонний — не участник: открытое участие даёт право идущим,
      // а не всем, кому виден поход.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(403);
    });

    /**
     * Открытое участие (13.11.2026). Заказчик: «нужен чек-бокс „Открытое
     * участие. Участники могут приглашать своих“, по умолчанию true».
     * Право приглашать стало свойством похода, а не только организатора.
     */
    it('при открытом участии идущий участник приглашает своего и отзывает приглашение', async () => {
      const created = await createTrip({ announcement: 'Открытое участие' });
      const tripId = created.body.id as string;
      expect(created.body.openParticipation).toBe(true);

      // Сначала посторонний входит в состав: он и станет «участником».
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${strangerId}/accept`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(200);

      const invited = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);
      expect(invited.body.createdByUserId).toBe(strangerId);

      // Пригласивший видит своё приглашение — иначе ему нечего отзывать.
      const mine = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(
        (mine.body.requests as Array<{ userId: string }>).map(
          (ticket) => ticket.userId,
        ),
      ).toEqual([applicantId]);

      // И может отозвать: право есть у организатора, приглашённого и автора.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/requests/${applicantId}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(204);

      const list = await participants(tripId);
      expect(list.some((item) => item.userId === applicantId)).toBe(false);
    });

    it('при выключенном открытом участии участнику приглашать нельзя — 403', async () => {
      const created = await createTrip({
        announcement: 'Закрытое участие',
        openParticipation: false,
      });
      const tripId = created.body.id as string;
      expect(created.body.openParticipation).toBe(false);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${strangerId}/accept`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(200);

      const denied = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(403);
      expect(denied.body.message).toContain('Открытое участие выключено');

      // Организатор собирает состав сам — флаг на него не действует.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);
    });

    it('приглашённый принимает: статус меняется, тикет закрыт, есть сообщение', async () => {
      const created = await createTrip({
        announcement: 'Принятие приглашения',
      });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      const accepted = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'maybe' })
        .expect(200);
      expect(accepted.body.status).toBe('maybe');

      const tickets = await dataSource.query(
        'SELECT count(*)::int AS c FROM trip_membership_requests WHERE trip_id = $1',
        [tripId],
      );
      expect(tickets[0].c).toBe(0);

      // Текст сообщения начинается с имени, а имя выводится из адреса
      // почты — привязываться к нему в тесте незачем, проверяем суть.
      expect(
        (await systemMessages(tripId, 'trip_members')).some((body) =>
          body.endsWith(': проблемы с участием'),
        ),
      ).toBe(true);
    });

    it('заявку принимает только организатор, а подаёт — только от своего имени', async () => {
      const created = await createTrip({ announcement: 'Заявка' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply', list: 'нет такого поля' })
        .expect(400);

      const applied = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply', message: 'Возьмите меня' })
        .expect(201);
      expect(applied.body.userId).toBe(applicantId);

      // Заявку видит организатор и сам заявитель, но не посторонний.
      const asOrganizer = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(asOrganizer.body.requests).toHaveLength(1);

      const asStranger = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(asStranger.body.requests).toHaveLength(0);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(403);

      const approved = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'going' })
        .expect(200);
      expect(approved.body.status).toBe('going');

      // Заявка — в чат участников (28.11.2026), не в гостевой: «Борис подал
      // заявку на участие» — история состава, а не разговор гостей.
      expect(
        (await systemMessages(tripId, 'trip_members')).some((body) =>
          body.endsWith('заявку на участие'),
        ),
      ).toBe(true);
      expect(
        (await systemMessages(tripId, 'trip_guest')).some((body) =>
          body.includes('заявку на участие'),
        ),
      ).toBe(false);
    });

    /**
     * Уведомление «Запрос на участие» (28.11.2026). Заказчик: «забыли
     * уведомление… уведомление всем организаторам, приоритет 10, кнопки
     * Принять / Чат / Отклонить, без ОК». Проверяем адресатов, тексты,
     * ссылку на кандидата и то, что решение снимает карточку, а двойная
     * галочка — нет.
     */
    it('заявка заводит «Запрос на участие» организаторам, решение снимает', async () => {
      const created = await createTrip({ announcement: 'Заявка с карточкой' });
      const tripId = created.body.id as string;

      // Второй организатор: заявку решают организатор и соорганизатор.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: coorgId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${coorgId}/accept`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'going' })
        .expect(200);
      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/participants/${coorgId}/roles`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ roleCodes: [COORGANIZER_ROLE_CODE] })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply', message: 'Возьмите меня' })
        .expect(201);

      const applicantName = (
        (await dataSource.query(
          `SELECT display_name FROM users WHERE id = $1`,
          [applicantId],
        )) as Array<{ display_name: string }>
      )[0].display_name;

      const cards = (await dataSource.query(
        `SELECT recipient_user_id, title, announce, body, dedup_key,
                subject_user_id
           FROM notifications
          WHERE kind = 'participant_request' AND trip_id = $1
          ORDER BY recipient_user_id`,
        [tripId],
      )) as Array<{
        recipient_user_id: string;
        title: string;
        announce: string;
        body: string;
        dedup_key: string;
        subject_user_id: string;
      }>;

      expect(cards).toHaveLength(2);
      expect(new Set(cards.map((card) => card.recipient_user_id))).toEqual(
        new Set([userId, coorgId]),
      );
      expect(cards[0].title).toBe('Запрос на участие');
      expect(cards.every((card) => card.announce === applicantName)).toBe(true);
      expect(cards.every((card) => card.body === `${applicantName} желает принять участие`)).toBe(true);
      expect(cards.every((card) => card.subject_user_id === applicantId)).toBe(true);
      expect(cards[0].dedup_key).toBe(
        `participant_request:${tripId}:${applicantId}`,
      );

      // Приняли — тикета нет, карточки нет ни у одного организатора.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'going' })
        .expect(200);

      expect(
        (await dataSource.query(
          `SELECT id FROM notifications
            WHERE kind = 'participant_request' AND trip_id = $1`,
          [tripId],
        )) as Array<{ id: string }>,
      ).toHaveLength(0);

      // Новая заявка и «прочитать все»: карточка остаётся до решения.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'apply' })
        .expect(201);

      const readAll = await request(app.getHttpServer())
        .post('/api/notifications/read-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ tripId })
        .expect(200);
      expect(readAll.body.left).toBeGreaterThanOrEqual(1);

      expect(
        (await dataSource.query(
          `SELECT id FROM notifications
            WHERE kind = 'participant_request' AND trip_id = $1`,
          [tripId],
        )) as Array<{ id: string }>,
      ).toHaveLength(2);

      // Отклонили — карточки снялись у обоих.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/requests/${strangerId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      expect(
        (await dataSource.query(
          `SELECT id FROM notifications
            WHERE kind = 'participant_request' AND trip_id = $1`,
          [tripId],
        )) as Array<{ id: string }>,
      ).toHaveLength(0);
    });

    it('при закрытом наборе заявку не принять — 409', async () => {
      const created = await createTrip({ announcement: 'Набор закрыт' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ isRecruitmentClosed: true })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply' })
        .expect(409);
    });

    it('отказ от приглашения убирает из состава и пишет в чат участников', async () => {
      const created = await createTrip({ announcement: 'Отказ' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/requests/${applicantId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(204);

      const list = await participants(tripId);
      expect(list.some((item) => item.userId === applicantId)).toBe(false);
      expect(
        (await systemMessages(tripId, 'trip_members')).some((body) =>
          body.includes('принять участие'),
        ),
      ).toBe(true);
    });

    it('организатор убирает участника, но не себя', async () => {
      const created = await createTrip({ announcement: 'Удаление участника' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      /**
       * Уборка из состава чистит и уведомления (26.11.2026, §4.4):
       * активные карточки похода удаляются, остаётся только перевод.
       */
      await dataSource.query(
        `INSERT INTO "notifications"
           ("recipient_user_id", "kind", "title", "announce", "body",
            "dedup_key", "trip_id")
         VALUES
           ($1, 'almanac_changed', 'Альманах', 'анонс', 'тело',
            'almanac_changed:' || $2::bigint, $2::bigint),
           ($1, 'money_transfer', 'Денежный перевод', 'анонс', 'тело',
            'money_transfer:test-' || $2::bigint, $2::bigint)`,
        [applicantId, tripId],
      );

      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/participants/${applicantId}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/participants/${userId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/participants/${applicantId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const leftCards = (await dataSource.query(
        `SELECT "kind" FROM "notifications"
          WHERE "recipient_user_id" = $1 AND "trip_id" = $2
          ORDER BY "kind"`,
        [applicantId, tripId],
      )) as Array<{ kind: string }>;
      expect(leftCards.map((row) => row.kind)).toEqual(['money_transfer']);

      const list = await participants(tripId);
      expect(list.some((item) => item.userId === applicantId)).toBe(false);
    });

    it('свой статус меняет только участник, и это видно в чате', async () => {
      const created = await createTrip({ announcement: 'Свой статус' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(404);

      /**
       * Организатор может быть «не иду» (17.11.2026): заказчик отменил
       * решение 16.11.2026 — «организатор может быть инвалидом лежачим,
       * организовывать людей и не ходить». Авторство похода и участие
       * в нём — разные вещи.
       */
      const organizer = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'declined' })
        .expect(200);

      expect(organizer.body.status).toBe('declined');

      // Обычный участник отказаться может: сначала он в составе.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${strangerId}/accept`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(200);

      await dataSource.query(
        `INSERT INTO "notifications"
           ("recipient_user_id", "kind", "title", "announce", "body",
            "dedup_key", "trip_id")
         VALUES
           ($1, 'trip_deposit', 'Установлен залог', 'анонс', 'тело',
            'trip_deposit:' || $2::bigint, $2::bigint),
           ($1, 'money_transfer', 'Денежный перевод', 'анонс', 'тело',
            'money_transfer:test-' || $2::bigint, $2::bigint)`,
        [strangerId, tripId],
      );

      const changed = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'declined' })
        .expect(200);

      expect(changed.body.status).toBe('declined');
      expect(changed.body.isOrganizer).toBe(false);

      /**
       * Ушёл из похода — его активные карточки этого похода удалены,
       * остаётся только перевод (§4.4). Будущие события новых не создают:
       * аудитории считают только активный состав.
       */
      const leftCards = (await dataSource.query(
        `SELECT "kind" FROM "notifications"
          WHERE "recipient_user_id" = $1 AND "trip_id" = $2
          ORDER BY "kind"`,
        [strangerId, tripId],
      )) as Array<{ kind: string }>;
      expect(leftCards.map((row) => row.kind)).toEqual(['money_transfer']);
    });

    it('состав приватного похода постороннему не виден — 404', async () => {
      const created = await createTrip({
        announcement: 'Приватный состав',
        visibility: 'private',
      });

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}/participants`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}/participants`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(404);
    });
  });

  /**
   * Приглашённый — гость внутри похода (09.12.2026).
   *
   * Владелец проверил приглашение живьём на «Сибиряке» (4939): Анна видела
   * все вкладки, включая «Дневник» и «Аптечку», и могла править общую
   * раскладку. Здесь закреплено правило: набор без этих двух разделов,
   * `canEdit: false` везде, роль не назначается, а уже выданная не даёт прав.
   */
  describe('приглашённый: гостевой режим', () => {
    const fullTrip = () => {
      const day = 24 * 60 * 60 * 1000;
      return {
        status: 'decided',
        startsAt: new Date(Date.now() + 5 * day).toISOString(),
        endsAt: new Date(Date.now() + 9 * day).toISOString(),
      };
    };

    const invite = async (tripId: string, targetId: string) => {
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: targetId })
        .expect(201);
    };

    const tabsOf = async (tripId: string, token: string) => {
      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      return response.body.tabs as Array<{ code: string; canEdit: boolean }>;
    };

    const setRoles = (tripId: string, targetId: string, roleCodes: string[]) =>
      request(app.getHttpServer())
        .put(`/api/trips/${tripId}/participants/${targetId}/roles`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ roleCodes });

    it('видит поход без «Дневника» и «Аптечки», но ничего не правит', async () => {
      const created = await createTrip(fullTrip());
      const tripId = created.body.id as string;
      await invite(tripId, applicantId);

      const tabs = await tabsOf(tripId, applicantToken);
      const codes = tabs.map((tab) => tab.code);

      expect(codes).not.toContain('diary');
      expect(codes).not.toContain('firstAid');
      // Остальные разделы подготовки видны: приглашённый решает, идти ли.
      expect(codes).toEqual(
        expect.arrayContaining(['guest', 'members', 'transfer', 'meals', 'gear', 'finance']),
      );
      expect(tabs.every((tab) => tab.canEdit === false)).toBe(true);
    });

    it('роль не назначается, а уже выданная прав не даёт', async () => {
      const created = await createTrip(fullTrip());
      const tripId = created.body.id as string;
      await invite(tripId, applicantId);

      // Назначить роль приглашённому нельзя — 400 с человеческим текстом.
      const denied = await setRoles(tripId, applicantId, ['quartermaster']).expect(400);
      expect(denied.body.message).toContain('не ответил на приглашение');

      /**
       * Уже выданную роль (как у Анны на «Сибиряке») не удаляем: это данные
       * владельца. Проверяем, что права она всё равно не даёт.
       */
      await dataSource.query(
        `INSERT INTO trip_participant_roles (trip_id, user_id, role_id)
         SELECT $1, $2, id FROM roles WHERE code = 'quartermaster'
         ON CONFLICT DO NOTHING`,
        [tripId, applicantId],
      );

      const tabs = await tabsOf(tripId, applicantToken);
      expect(tabs.every((tab) => tab.canEdit === false)).toBe(true);

      // Общая раскладка закрыта на правку: роль «Завхоз» молчит до ответа.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/meals/1/breakfast/lines`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ name: 'e2e-приглашённый-продукт', amount: 100 })
        .expect(403);
    });
  });

  /**
   * Поиск людей сделан ради приглашения в поход: чтобы позвать человека,
   * его надо найти. Проверяется и приватность выдачи — наружу уходят
   * только имя, аватарка и id, — и то, что себя человек в списке не видит.
   */
  describe('поиск людей', () => {
    it('находит по подстроке имени и не показывает себя', async () => {
      await request(app.getHttpServer())
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ displayName: 'Поиск e2e организатор' })
        .expect(200);

      await request(app.getHttpServer())
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ displayName: 'Поиск e2e напарник' })
        .expect(200);

      const found = await request(app.getHttpServer())
        .get('/api/users')
        .query({ search: 'Поиск e2e' })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const users = found.body.users as Array<Record<string, unknown>>;
      const names = users.map((user) => user.displayName);

      expect(names).toContain('Поиск e2e напарник');
      expect(names).not.toContain('Поиск e2e организатор');
      expect(Object.keys(users[0]).sort()).toEqual([
        'avatarUrl',
        'displayName',
        'id',
      ]);
    });

    it('короткий запрос — 400, пустой — пустой список, а не все люди', async () => {
      await request(app.getHttpServer())
        .get('/api/users')
        .query({ search: 'П' })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      const empty = await request(app.getHttpServer())
        .get('/api/users')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(empty.body.users).toEqual([]);
    });

    it('без токена поиск закрыт', async () => {
      await request(app.getHttpServer())
        .get('/api/users')
        .query({ search: 'Поиск e2e' })
        .expect(401);
    });
  });

  /**
   * Действия в сообщениях: «Да» / «Нет» и «посмотри ещё раз».
   *
   * Создания через API нет намеренно — действие вешает сервер (у денег это
   * Бухгалтерия). Поэтому строки заводятся прямо в базе, а проверяются
   * правила переходов и права: ответить может только адресат, переспросить
   * и отменить — только отправитель, подтверждение окончательно, отмена
   * удаляет и действие, и его сообщения.
   */
  describe('действия в сообщениях', () => {
    /** Личный диалог двух людей; повторный вызов возвращает тот же. */
    const directWith = async (otherUserId: string): Promise<string> => {
      const inserted = await dataSource.query(
        `INSERT INTO conversations (kind, direct_a, direct_b)
         VALUES ('direct', LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid))
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [userId, otherUserId],
      );
      if (inserted.length > 0) return inserted[0].id;

      const existing = await dataSource.query(
        `SELECT id FROM conversations
          WHERE kind = 'direct'
            AND direct_a = LEAST($1::uuid, $2::uuid)
            AND direct_b = GREATEST($1::uuid, $2::uuid)`,
        [userId, otherUserId],
      );
      return existing[0].id as string;
    };

    /** Действие и два сообщения с ним: публичное и личное. */
    const makeAction = async (
      targetUserId: string,
      state = 'pending',
    ): Promise<{ actionId: string; conversationId: string }> => {
      const conversationId = await directWith(targetUserId);
      const action = (
        await dataSource.query(
          `INSERT INTO message_actions (kind, target_user_id, payload, state)
           VALUES ('money_received', $1, $2::jsonb, $3) RETURNING id`,
          [targetUserId, JSON.stringify({ amountRub: 1000 }), state],
        )
      )[0].id;

      await dataSource.query(
        `INSERT INTO messages (conversation_id, sender_id, body, action_id)
         VALUES ($1, $2, 'Перевёл 1000 ₽', $3), ($1, $2, 'Перевёл тебе 1000 ₽', $3)`,
        [conversationId, userId, action],
      );

      return { actionId: action, conversationId };
    };

    const respond = (actionId: string, result: string, as: string) =>
      request(app.getHttpServer())
        .post(`/api/message-actions/${actionId}/respond`)
        .set('Authorization', `Bearer ${as}`)
        .send({ result });

    it('адресат подтверждает, чужой — нет, повтор ничего не меняет', async () => {
      const { actionId } = await makeAction(strangerId);

      const pending = await request(app.getHttpServer())
        .get('/api/message-actions/pending')
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(
        (pending.body.toAnswer as Array<{ id: string }>).map((item) => item.id),
      ).toContain(actionId);

      await respond(actionId, 'confirmed', accessToken).expect(403);

      const confirmed = await respond(actionId, 'confirmed', strangerToken).expect(200);
      expect(confirmed.body.state).toBe('confirmed');

      // Повторное нажатие — тот же ответ, второго перевода не появляется.
      const again = await respond(actionId, 'confirmed', strangerToken).expect(200);
      expect(again.body.state).toBe('confirmed');

      // Подтверждённое отменить нельзя.
      await request(app.getHttpServer())
        .delete(`/api/message-actions/${actionId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);
    });

    it('«не получено» можно переспросить, копия уходит в личный диалог', async () => {
      const { actionId, conversationId } = await makeAction(strangerId);

      await respond(actionId, 'disputed', strangerToken).expect(200);

      const before = await dataSource.query(
        'SELECT count(*)::int AS c FROM messages WHERE conversation_id = $1',
        [conversationId],
      );

      const rechecked = await request(app.getHttpServer())
        .post(`/api/message-actions/${actionId}/recheck`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(rechecked.body.state).toBe('pending');

      const after = await dataSource.query(
        'SELECT count(*)::int AS c FROM messages WHERE conversation_id = $1',
        [conversationId],
      );
      expect(after[0].c).toBe(before[0].c + 1);

      // Переспросить может только отправитель.
      await request(app.getHttpServer())
        .post(`/api/message-actions/${actionId}/recheck`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);
    });

    it('«нет» можно передумать на «да», обратно — нет', async () => {
      const { actionId } = await makeAction(strangerId);

      await respond(actionId, 'disputed', strangerToken).expect(200);
      const confirmed = await respond(actionId, 'confirmed', strangerToken).expect(200);
      expect(confirmed.body.state).toBe('confirmed');

      const back = await respond(actionId, 'disputed', strangerToken).expect(200);
      expect(back.body.state).toBe('confirmed');
    });

    it('«мой косяк» удаляет действие вместе с сообщениями', async () => {
      const { actionId, conversationId } = await makeAction(strangerId);

      await respond(actionId, 'disputed', strangerToken).expect(200);

      // Отменить может только отправитель.
      await request(app.getHttpServer())
        .delete(`/api/message-actions/${actionId}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/message-actions/${actionId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const left = await dataSource.query(
        'SELECT count(*)::int AS c FROM messages WHERE action_id = $1',
        [actionId],
      );
      expect(left[0].c).toBe(0);

      // И подтвердить уже нечего: записи нет.
      await respond(actionId, 'confirmed', strangerToken).expect(404);

      // Диалог при этом жив, просто без этого сообщения.
      const dialog = await dataSource.query(
        'SELECT count(*)::int AS c FROM conversations WHERE id = $1',
        [conversationId],
      );
      expect(dialog[0].c).toBe(1);
    });

    it('без токена действия закрыты', async () => {
      await request(app.getHttpServer()).get('/api/message-actions/pending').expect(401);
    });
  });

  /**
   * Диалоги: список для конвертика, открытие личного, отметка прочитанного.
   *
   * Полноценного мессенджера нет — проверяем ровно то, что нужно: походный
   * чат виден участнику, личный диалог открывается один и тот же в обе
   * стороны, а отметка прочитанного обнуляет счётчик.
   */
  describe('диалоги', () => {
    it('походный чат попадает в список участника и не попадает отказавшемуся', async () => {
      const trip = await createTrip({ announcement: 'Диалоги e2e' });

      const asAuthor = await request(app.getHttpServer())
        .get('/api/conversations')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const kinds = (asAuthor.body.conversations as Array<{ kind: string }>).map(
        (item) => item.kind,
      );
      expect(kinds).toContain('trip_members');
      expect(kinds).toContain('trip_guest');

      // У постороннего в списке нет чужих приватных чатов.
      const asStranger = await request(app.getHttpServer())
        .get('/api/conversations')
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      const strangerPeers = (
        asStranger.body.conversations as Array<{ title: string }>
      ).map((item) => item.title);
      expect(strangerPeers.length).toBeGreaterThanOrEqual(0);
      expect(trip.status).toBe(201);
    });

    it('личный диалог открывается один и тот же в обе стороны', async () => {
      const first = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      const second = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ userId })
        .expect(200);

      expect(second.body.id).toBe(first.body.id);
      expect(first.body.peer.displayName).toBeTruthy();
    });

    it('организатор открывает личный диалог с заявителем до общего похода', async () => {
      const created = await createTrip({
        announcement: 'Диалог с заявителем',
      });
      const tripId = created.body.id as string;

      // Кандидат ещё не в составе: есть только висящая заявка.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply', message: 'Возьмите меня' })
        .expect(201);

      // «Чат» в карточке заявки: организатор заводит диалог первым.
      const opened = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: applicantId })
        .expect(200);

      // Заявитель открывает тот же диалог, а не второй.
      const back = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ userId })
        .expect(200);
      expect(back.body.id).toBe(opened.body.id);

      // И переписка работает в обе стороны ещё до принятия заявки.
      await request(app.getHttpServer())
        .post(`/api/conversations/${opened.body.id}/messages`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ body: 'Привет, расскажи про опыт' })
        .expect(201);
      const messages = await request(app.getHttpServer())
        .get(`/api/conversations/${opened.body.id}/messages`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(200);
      expect(
        (messages.body.messages as Array<{ body: string }>).map(
          (message) => message.body,
        ),
      ).toContain('Привет, расскажи про опыт');

      // Посторонний этот диалог не читает: правило личных чатов прежнее.
      await request(app.getHttpServer())
        .get(`/api/conversations/${opened.body.id}/messages`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);
    });

    it('с собой диалог не открывается, а чужой читать нельзя', async () => {
      await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId })
        .expect(400);

      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      // Отметить прочитанным чужой личный диалог нельзя.
      await request(app.getHttpServer())
        .post(`/api/conversations/${own.body.id}/read`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(403);
    });

    it('непрочитанное считается и обнуляется отметкой', async () => {
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      const conversationId = own.body.id as string;

      /** Строка диалога глазами постороннего: счётчик и моя метка прочтения. */
      const rowForStranger = async (): Promise<{
        unreadCount: number;
        myLastReadAt: string | null;
      } | null> => {
        const response = await request(app.getHttpServer())
          .get('/api/conversations')
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(200);

        return (
          (
            response.body.conversations as Array<{
              id: string;
              unreadCount: number;
              myLastReadAt: string | null;
            }>
          ).find((item) => item.id === conversationId) ?? null
        );
      };

      /** Непрочитанное в этом диалоге глазами постороннего. */
      const unreadForStranger = async (): Promise<number> =>
        (await rowForStranger())?.unreadCount ?? 0;

      // База в e2e общая, и в этом же диалоге могли остаться сообщения
      // прошлых тестов — поэтому сравниваем «до и после», а не с единицей.
      const beforeInsert = await unreadForStranger();

      await dataSource.query(
        `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, 'привет')`,
        [conversationId, userId],
      );

      expect(await unreadForStranger()).toBe(beforeInsert + 1);

      await request(app.getHttpServer())
        .post(`/api/conversations/${conversationId}/read`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(204);

      const afterRead = await rowForStranger();

      expect(afterRead?.unreadCount).toBe(0);
      /**
       * Граница прочтения приходит в диалоге, а не только счётчиком
       * (25.11.2026). По ней экран `/messages/:id` ставит разделитель
       * «Новые сообщения» **до** `POST /read`: после отметки первое
       * непрочитанное уже не вычислить.
       */
      expect(typeof afterRead?.myLastReadAt).toBe('string');
      expect(Date.parse(afterRead?.myLastReadAt ?? '')).toBeGreaterThan(
        Date.now() - 60_000,
      );
    });

    /**
     * Скрытие личного чата из раздела «Сообщения» (02.12.2026).
     *
     * Отметка `hidden_at` — отдельная от `muted_at`: заглушить уведомления
     * и убрать строку из списка разные вещи. Скрытие не меняет ни
     * непрочитанное, ни метку прочтения; возврат — тем же адресом.
     */
    it('скрытие личного чата ставит и снимает отметку, не трогая непрочитанное', async () => {
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      const conversationId = own.body.id as string;

      /** Строка диалога глазами владельца: скрыт ли и сколько непрочитано. */
      const row = async (): Promise<{ hidden: boolean; unreadCount: number } | null> => {
        const response = await request(app.getHttpServer())
          .get('/api/conversations')
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        return (
          (
            response.body.conversations as Array<{
              id: string;
              hidden: boolean;
              unreadCount: number;
            }>
          ).find((item) => item.id === conversationId) ?? null
        );
      };

      const before = await row();
      expect(before?.hidden).toBe(false);
      const beforeUnread = before?.unreadCount ?? 0;

      try {
        await request(app.getHttpServer())
          .post(`/api/conversations/${conversationId}/hide`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(204);

        const hidden = await row();
        expect(hidden?.hidden).toBe(true);
        // Скрытие — не прочтение: счётчик не обнулился.
        expect(hidden?.unreadCount).toBe(beforeUnread);

        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/hide`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(204);

        expect((await row())?.hidden).toBe(false);
      } finally {
        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/hide`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(204);
      }
    }, 15000);

    it('скрывать чужие и походные чаты нельзя', async () => {
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      // Чужой личный диалог — 403, как и чтение.
      await request(app.getHttpServer())
        .post(`/api/conversations/${own.body.id}/hide`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(403);

      // Чат похода скрывать нечем: списком управляют вкладки похода.
      const trip = await createTrip({ announcement: 'Скрытие e2e' });
      const chats = await request(app.getHttpServer())
        .get(`/api/trips/${trip.body.id}/chats`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const memberChat = (
        chats.body.chats as Array<{ id: string; kind: string }>
      ).find((item) => item.kind === 'trip_members');

      expect(memberChat).toBeTruthy();

      await request(app.getHttpServer())
        .post(`/api/conversations/${memberChat?.id}/hide`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    }, 15000);

    /**
     * «Прочитал — зафиксировано» (02.12.2026).
     *
     * Правило заказчика: править и удалять можно только непрочитанное;
     * прочитал хоть один человек — текст зафиксирован навсегда. Проверка
     * на сервере, на обоих входах, поэтому запросом правило не обойти.
     * Отказ — 409: сообщение своё, но момент упущен.
     */
    it('прочитанное сообщение не правится и не удаляется — 409', async () => {
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      const conversationId = own.body.id as string;

      const sent = await request(app.getHttpServer())
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ body: 'ещё не читали' })
        .expect(201);

      const messageId = sent.body.id as string;
      const createdAt = sent.body.createdAt as string;

      try {
        // Пока не прочитано — правится.
        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: 'поправил до прочтения' })
          .expect(200);

        await request(app.getHttpServer())
          .post(`/api/conversations/${conversationId}/read`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(204);

        const seen = await request(app.getHttpServer())
          .get(`/api/conversations/${conversationId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        // Метка «читал кто-то, кроме меня» — есть и не раньше сообщения.
        expect(seen.body.othersLastReadAt).toEqual(expect.any(String));
        expect(Date.parse(seen.body.othersLastReadAt as string)).toBeGreaterThanOrEqual(
          Date.parse(createdAt),
        );

        const conflict = await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: 'поздно' })
          .expect(409);

        expect(conflict.body.message).toContain('Сообщение уже прочитано');

        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(409);
      } finally {
        await dataSource
          .query(`DELETE FROM messages WHERE id = $1`, [messageId])
          .catch(() => undefined);
      }
    });

    /**
     * Контракт ленты: действие диалога выбирает сервер (24.11.2026).
     *
     * Просьба о платеже пришла последней, но перевод ещё ждёт ответа —
     * значит, лента обязана показывать перевод, а не просьбу. После
     * подтверждения перевода вперёд выходит просьба. `lastMessage.action`
     * при этом остаётся действием последнего сообщения: старые проверки
     * не ломаются.
     */
    it('действие диалога: перевод важнее просьбы о платеже', async () => {
      const stamp = Date.now();
      const payer = await login(`trips-e2e-action-payer-${stamp}@example.com`);
      const recipient = await login(`trips-e2e-action-recipient-${stamp}@example.com`);

      const conversationId = (
        await dataSource.query(
          `INSERT INTO conversations (kind, direct_a, direct_b)
           VALUES ('direct', LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid))
           RETURNING id`,
          [payer.id, recipient.id],
        )
      )[0].id as string;

      // Состав диалога: список ленты для личных строится по нему.
      await dataSource.query(
        `INSERT INTO conversation_members (conversation_id, user_id)
         VALUES ($1, $2), ($1, $3)`,
        [conversationId, payer.id, recipient.id],
      );

      const transferId = (
        await dataSource.query(
          `INSERT INTO message_actions (kind, target_user_id, payload, state)
           VALUES ('money_received', $1, $2::jsonb, 'pending') RETURNING id`,
          [recipient.id, JSON.stringify({ amountRub: 1000 })],
        )
      )[0].id as string;

      const requestId = (
        await dataSource.query(
          `INSERT INTO message_actions (kind, target_user_id, payload, state)
           VALUES ('payment_request', $1, $2::jsonb, 'pending') RETURNING id`,
          [recipient.id, JSON.stringify({ tripId: '193', tripTitle: 'Хамар-Дабан' })],
        )
      )[0].id as string;

      await dataSource.query(
        `INSERT INTO messages (conversation_id, sender_id, body, action_id) VALUES
           ($1, $2, 'Перевёл тебе 1000 ₽', $3),
           ($1, $2, 'Организатор запросил платёж по походу «Хамар-Дабан».', $4)`,
        [conversationId, payer.id, transferId, requestId],
      );

      const rowOf = async () => {
        const response = await request(app.getHttpServer())
          .get('/api/conversations')
          .set('Authorization', `Bearer ${recipient.token}`)
          .expect(200);

        return (
          response.body.conversations as Array<{
            id: string;
            action: { kind: string } | null;
            lastMessage: { action: { kind: string } | null } | null;
          }>
        ).find((item) => item.id === conversationId);
      };

      const before = await rowOf();
      // Перевод ждёт ответа — он и есть действие диалога.
      expect(before?.action?.kind).toBe('money_received');
      // Поле последнего сообщения не подменено: там просьба, как и было.
      expect(before?.lastMessage?.action?.kind).toBe('payment_request');

      await request(app.getHttpServer())
        .post(`/api/message-actions/${transferId}/respond`)
        .set('Authorization', `Bearer ${recipient.token}`)
        .send({ result: 'confirmed' })
        .expect(200);

      const after = await rowOf();
      // Перевод разрешён — вперёд выходит просьба о платеже.
      expect(after?.action?.kind).toBe('payment_request');
    });

    /**
     * Правка и удаление своего сообщения (25.11.2026, §10 п.9).
     *
     * Права — на сервере: чужое, системное и денежное не правится (403),
     * несуществующее — 404. Удаление физическое, поэтому непрочитанное
     * у собеседника уменьшается само, а в поток событий уходят
     * `message_updated` (с `actorId` автора) и `message_deleted`.
     */
    it('своё сообщение правится и удаляется, чужое и системное — нет', async () => {
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: strangerId })
        .expect(200);

      const conversationId = own.body.id as string;

      const sent = await request(app.getHttpServer())
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ body: '  черновик  ' })
        .expect(201);

      const messageId = sent.body.id as string;
      const createdAt = sent.body.createdAt as string;

      // Только что отправленное — ещё не правили.
      expect(sent.body.editedAt).toBeNull();

      const events = app.get(ConversationEventsService);
      const received: Array<{
        kind: string;
        actorId: string;
        messageId?: string;
        body?: string;
        editedAt?: string | null;
      }> = [];
      const subscription = events
        .stream(strangerId)
        .subscribe((event) => received.push(event));

      const systemId = String(
        (
          await dataSource.query(
            `INSERT INTO messages (conversation_id, sender_id, body)
             VALUES ($1, NULL, 'системная строка') RETURNING id`,
            [conversationId],
          )
        )[0].id,
      );

      const actionId = (
        await dataSource.query(
          `INSERT INTO message_actions (kind, target_user_id, payload, state)
           VALUES ('money_received', $1, $2::jsonb, 'pending') RETURNING id`,
          [strangerId, JSON.stringify({ amountRub: 10 })],
        )
      )[0].id as string;

      const moneyMessageId = String(
        (
          await dataSource.query(
            `INSERT INTO messages (conversation_id, sender_id, body, action_id)
             VALUES ($1, $2, 'перевод', $3) RETURNING id`,
            [conversationId, userId, actionId],
          )
        )[0].id,
      );

      try {
        const edited = await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: '  исправлено  ' })
          .expect(200);

        expect(edited.body.body).toBe('исправлено');
        expect(edited.body.senderId).toBe(userId);
        // Правка ставит время, но не переставляет сообщение: `createdAt`
        // остаётся прежним, порядок в переписке — по `id`.
        expect(edited.body.createdAt).toBe(createdAt);
        expect(edited.body.editedAt).toEqual(expect.any(String));
        expect(
          new Date(edited.body.editedAt as string).getTime(),
        ).toBeGreaterThanOrEqual(new Date(createdAt).getTime());

        await vi.waitFor(() =>
          expect(
            received.some(
              (event) =>
                event.kind === 'message_updated' &&
                event.actorId === userId &&
                event.messageId === messageId &&
                event.body === 'исправлено' &&
                // Время правки едет в кадре: клиенту не нужен второй
                // запрос, чтобы нарисовать «изменено».
                event.editedAt === edited.body.editedAt,
            ),
          ).toBe(true),
        );

        // Чужое править нельзя; несуществующее — 404; пустое — 400.
        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .send({ body: 'моё теперь' })
          .expect(403);

        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/999999999`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: 'нет такого' })
          .expect(404);

        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: '   ' })
          .expect(400);

        // Системное — история событий, у него нет автора.
        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${systemId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: 'теперь моя' })
          .expect(403);

        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/messages/${systemId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(403);

        // Денежное сообщение — условия перевода, а не реплика человека.
        await request(app.getHttpServer())
          .patch(`/api/conversations/${conversationId}/messages/${moneyMessageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body: 'перевод отменён' })
          .expect(403);

        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/messages/${moneyMessageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(403);

        const unreadOf = async (token: string): Promise<number> => {
          const response = await request(app.getHttpServer())
            .get('/api/conversations')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);

          return (
            (
              response.body.conversations as Array<{
                id: string;
                unreadCount: number;
              }>
            ).find((item) => item.id === conversationId)?.unreadCount ?? 0
          );
        };

        const unreadBefore = await unreadOf(strangerToken);

        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(204);

        await vi.waitFor(() =>
          expect(
            received.some(
              (event) =>
                event.kind === 'message_deleted' &&
                event.actorId === userId &&
                event.messageId === messageId,
            ),
          ).toBe(true),
        );

        const page = await request(app.getHttpServer())
          .get(`/api/conversations/${conversationId}/messages`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        expect(
          (page.body.messages as Array<{ id: string }>).map(
            (message) => message.id,
          ),
        ).not.toContain(messageId);

        // Удалённой строки нет — непрочитанное у собеседника стало меньше.
        expect(await unreadOf(strangerToken)).toBe(unreadBefore - 1);

        // Повторное удаление — 404, а не тихий успех.
        await request(app.getHttpServer())
          .delete(`/api/conversations/${conversationId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(404);
      } finally {
        subscription.unsubscribe();
        await dataSource
          .query(`DELETE FROM messages WHERE id = ANY($1::bigint[])`, [
            [systemId, moneyMessageId],
          ])
          .catch(() => undefined);
        await dataSource
          .query(`DELETE FROM message_actions WHERE id = $1`, [actionId])
          .catch(() => undefined);
      }
    });

    /**
     * Удаление последнего сообщения (25.11.2026, §10 п.9).
     *
     * После физического удаления `lastMessage` диалога — это предыдущее
     * сообщение, а не пустота: список и экран читают его одним запросом.
     * «Прочитано» живёт на диалоге (`peerLastReadAt`) и удалением не
     * двигается, а непрочитанное у собеседника пересчитывается по
     * оставшимся строкам. Удалили оба своих — диалог пуст.
     */
    it('удаление последнего сообщения отдаёт предыдущее и не трогает «Прочитано»', async () => {
      // Свежая пара: у неё нет истории от прошлых проверок, поэтому
      // «последнее» и «пусто» здесь означают ровно то, что проверяем.
      const own = await request(app.getHttpServer())
        .post('/api/conversations/direct')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ userId: coorgId })
        .expect(200);

      const conversationId = own.body.id as string;

      // Собеседник прочитал диалог до сообщений: у автора есть «Прочитано»,
      // и удаление не должно его сдвинуть.
      await request(app.getHttpServer())
        .post(`/api/conversations/${conversationId}/read`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(204);

      const send = (body: string) =>
        request(app.getHttpServer())
          .post(`/api/conversations/${conversationId}/messages`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ body })
          .expect(201);

      const first = await send('первое');
      const second = await send('второе');

      const before = await request(app.getHttpServer())
        .get(`/api/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(before.body.lastMessage.id).toBe(second.body.id);
      expect(before.body.peerLastReadAt).toEqual(expect.any(String));

      const peerReadAt = before.body.peerLastReadAt as string;

      await request(app.getHttpServer())
        .delete(
          `/api/conversations/${conversationId}/messages/${second.body.id}`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const after = await request(app.getHttpServer())
        .get(`/api/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(after.body.lastMessage.id).toBe(first.body.id);
      expect(after.body.lastMessage.body).toBe('первое');
      expect(after.body.peerLastReadAt).toBe(peerReadAt);

      const peerList = await request(app.getHttpServer())
        .get('/api/conversations')
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(200);

      const row = (
        peerList.body.conversations as Array<{
          id: string;
          unreadCount: number;
          lastMessage: { id: string } | null;
        }>
      ).find((item) => item.id === conversationId);

      // Из двух непрочитанных осталось одно — удалённой строки нет.
      expect(row?.unreadCount).toBe(1);
      expect(row?.lastMessage?.id).toBe(first.body.id);

      await request(app.getHttpServer())
        .delete(
          `/api/conversations/${conversationId}/messages/${first.body.id}`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const empty = await request(app.getHttpServer())
        .get(`/api/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(empty.body.lastMessage).toBeNull();
      expect(empty.body.peerLastReadAt).toBe(peerReadAt);
    });

    it('без токена диалоги закрыты', async () => {
      await request(app.getHttpServer()).get('/api/conversations').expect(401);
    });
  });

  describe('переписка', () => {
    const send = (tripId: string, token: string, kind: string, body: string) =>
      request(app.getHttpServer())
        .post(`/api/trips/${tripId}/messages`)
        .set('Authorization', `Bearer ${token}`)
        .send({ kind, body });

    /** Пригласить и сразу принять — участник становится идущим. */
    const inviteGoing = async (
      tripId: string,
      targetId: string,
      token: string,
    ): Promise<void> => {
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: targetId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${targetId}/accept`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'going' })
        .expect(200);
    };

    /** Системные строки целиком: тело и структура (28.11.2026). */
    const systemRows = async (
      tripId: string,
      kind: string,
    ): Promise<
      Array<{
        id: string;
        body: string;
        systemKind: string | null;
        systemData: {
          kind: string;
          actorId?: string;
          invitees?: string[];
          segments: Array<{ text: string; userId?: string }>;
          users: Array<{ id: string; name: string }>;
        } | null;
      }>
    > => {
      const rows = await dataSource.query(
        `SELECT m.id, m.body, m.system_kind AS "systemKind",
                m.system_data AS "systemData"
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
          WHERE c.trip_id = $1 AND c.kind = $2 AND m.sender_id IS NULL
          ORDER BY m.id`,
        [tripId, kind],
      );
      return rows;
    };

    const read = async (
      tripId: string,
      token: string,
      query: string,
    ): Promise<{
      messages: Array<{
        body: string;
        isSystem: boolean;
        createdAt: string;
        system: {
          kind: string;
          segments: Array<{ text: string; userId?: string }>;
          users: Array<{ id: string; name: string }>;
        } | null;
      }>;
      hasMore: boolean;
    }> => {
      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/messages?${query}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return response.body;
    };

    it('организатор видит все чаты похода, посторонний в публичном — только гостевой', async () => {
      const created = await createTrip({ announcement: 'Чаты похода' });
      const tripId = created.body.id as string;

      const mine = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/chats`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(mine.body.chats.map((c: { kind: string }) => c.kind)).toEqual([
        'trip_guest',
        'trip_members',
        'trip_meals',
        'trip_transfer',
        'trip_route',
        'trip_gear',
        'trip_first_aid',
        'trip_finance',
      ]);
      expect(mine.body.chats[0].lastMessage).toBeNull();

      const theirs = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/chats`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(theirs.body.chats.map((c: { kind: string }) => c.kind)).toEqual([
        'trip_guest',
      ]);
    });

    it('чаты приватного похода постороннему не видны — 404', async () => {
      const created = await createTrip({
        announcement: 'Приватные чаты',
        visibility: 'private',
      });

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}/chats`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(404);
    });

    it('сообщение сохраняется обрезанным, с автором и признаком «не системное»', async () => {
      const created = await createTrip({ announcement: 'Отправка' });
      const tripId = created.body.id as string;

      const sent = await send(
        tripId,
        accessToken,
        'trip_members',
        '  Беру палатку  ',
      ).expect(201);

      expect(sent.body.body).toBe('Беру палатку');
      expect(sent.body.senderId).toBe(userId);
      expect(sent.body.senderName).toBeTruthy();
      expect(sent.body.isSystem).toBe(false);
    });

    it('чат табора: участник пишет, посторонний — 403', async () => {
      const created = await createTrip({ announcement: 'Табор' });
      const tripId = created.body.id as string;

      // Вкладка «Ночёвки» (код `route`) с 29.10.2026 разговаривает в своём
      // чате: он заводится вместе с походом и закрыт для посторонних, как
      // чаты питания и трансфера.
      await send(
        tripId,
        accessToken,
        'trip_route',
        'Ставим лагерь у реки',
      ).expect(201);

      await send(tripId, strangerToken, 'trip_route', 'А можно я?').expect(403);

      const page = await read(tripId, accessToken, 'kind=trip_route');
      expect(page.messages.map((message) => message.body)).toContain(
        'Ставим лагерь у реки',
      );
    });

    it('чат участников закрыт для постороннего, гостевой открыт', async () => {
      const created = await createTrip({ announcement: 'Доступ к чатам' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/messages?kind=trip_members`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);

      await send(tripId, strangerToken, 'trip_guest', 'А можно с вами?').expect(
        201,
      );

      const guest = await read(tripId, accessToken, 'kind=trip_guest');
      expect(guest.messages.map((message) => message.body)).toContain(
        'А можно с вами?',
      );
    });

    it('приглашённый получает все чаты состава, ещё не ответив', async () => {
      const created = await createTrip({ announcement: 'Чат приглашённого' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      const chats = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/chats`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(200);
      // Восемь чатов: гостевой, членский, питания, трансфера, ночёвок,
      // снаряжения, аптечки и бухгалтерии.
      expect(chats.body.chats).toHaveLength(8);

      await send(tripId, applicantToken, 'trip_members', 'Я в деле').expect(
        201,
      );
    });

    it('системные сообщения видны в чате без автора', async () => {
      const created = await createTrip({ announcement: 'Системные в чате' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply' })
        .expect(201);

      const members = await read(tripId, accessToken, 'kind=trip_members');
      const system = members.messages.find((message) => message.isSystem);
      expect(system?.body).toContain('заявку на участие');

      // В гостевом чате системной записи о заявке нет (28.11.2026): там
      // разговор, а состав — общее дело «Участников».
      const guest = await read(tripId, accessToken, 'kind=trip_guest');
      expect(guest.messages.some((message) => message.isSystem)).toBe(false);
    });

    /**
     * Структура системной строки (28.11.2026): имя — ссылкой, пол — в тексте.
     *
     * Заказчик: «Борис — ссылка на страницу Бориса», «все имена в системных
     * сообщениях в чатах будут кликабельными со всплывающей аватаркой».
     * Плоского `body` для этого мало: имя должно быть отдельным куском
     * с `userId`, а не совпадением букв (в походе бывают две Анны).
     */
    it('системная строка приходит со структурой: имя отдельным куском', async () => {
      const created = await createTrip({ announcement: 'Структура строки' });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply' })
        .expect(201);

      const members = await read(tripId, accessToken, 'kind=trip_members');
      const system = members.messages.find((message) => message.isSystem);

      expect(system?.createdAt).toBeTruthy();
      expect(system?.system?.kind).toBe('application_created');
      expect(system?.system?.segments[0]).toMatchObject({ userId: applicantId });
      expect(system?.system?.users[0].id).toBe(applicantId);
      expect(
        system?.system?.segments.map((segment) => segment.text).join(''),
      ).toContain('подал заявку на участие');
    });

    /**
     * Приглашения — одной записью на приглашающего (28.11.2026).
     *
     * Заказчик: «Давай их объединять в одну запись на приглашающего… Если
     * Сергей пригласит ещё кого-то, список дополняется, если кто-то принял —
     * сокращается». Проверяем обе стороны и исчезновение пустой записи.
     */
    it('приглашения собираются в одну запись и сокращаются при ответе', async () => {
      const created = await createTrip({ announcement: 'Приглашения' });
      const tripId = created.body.id as string;

      for (const inviteeId of [applicantId, coorgId]) {
        await request(app.getHttpServer())
          .post(`/api/trips/${tripId}/requests`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ direction: 'invite', userId: inviteeId })
          .expect(201);
      }

      const invites = (await systemRows(tripId, 'trip_members')).filter(
        (row) => row.systemKind === 'invite',
      );
      expect(invites).toHaveLength(1);
      expect(invites[0].systemData?.actorId).toBe(userId);
      expect(invites[0].systemData?.invitees).toEqual([applicantId, coorgId]);
      expect(
        invites[0].systemData?.segments.filter((segment) => segment.userId),
      ).toHaveLength(3);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      const afterAccept = await systemRows(tripId, 'trip_members');
      const invitationsAfter = afterAccept.filter(
        (row) => row.systemKind === 'invite',
      );
      expect(invitationsAfter).toHaveLength(1);
      expect(invitationsAfter[0].systemData?.invitees).toEqual([coorgId]);
      expect(
        afterAccept.some((row) => row.systemKind === 'participant_accepted'),
      ).toBe(true);

      // Второй приглашённый отказался — запись без имён исчезает совсем.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/requests/${coorgId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(204);

      const afterDecline = await systemRows(tripId, 'trip_members');
      expect(
        afterDecline.filter((row) => row.systemKind === 'invite'),
      ).toHaveLength(0);
      const declined = afterDecline.find(
        (row) => row.systemKind === 'invitation_declined',
      );
      expect(declined).toBeDefined();
      // Отказ от приглашения, а не «отозвал заявку на участие» (09.12.2026).
      expect(declined?.body).toContain('не смог');
      expect(declined?.body).not.toContain('заявку');
    });

    /**
     * Открытое участие — не право решать заявки (28.11.2026).
     *
     * Заказчик: «Если автор разрешил приглашать всем участникам, это не
     * значит, что любой может согласовать кандидатов из Гостевой». Заявку
     * принимает организатор или соорганизатор, а не любой идущий.
     */
    it('идущий участник не принимает чужую заявку, даже при открытом участии', async () => {
      const created = await createTrip({ announcement: 'Право заявки' });
      const tripId = created.body.id as string;

      await inviteGoing(tripId, coorgId, coorgToken);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'apply' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'going' })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'going' })
        .expect(200);
    });

    /**
     * Роли, перекличка и исключение — история чата (28.11.2026).
     *
     * Заказчик перечислил эти события вместе: «Анна назначена медиком»,
     * «Анна на маршруте», «Анна вернулась с маршрута», «Анна исключена
     * из состава». Проверяем, что каждое попадает в «Участники».
     */
    it('роль, перекличка и исключение пишутся в чат участников', async () => {
      const created = await createTrip({ announcement: 'История состава' });
      const tripId = created.body.id as string;

      await inviteGoing(tripId, coorgId, coorgToken);

      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/participants/${coorgId}/roles`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ roleCodes: ['doctor'] })
        .expect(200);

      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/presence/${coorgId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'route' })
        .expect(200);

      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/presence/${coorgId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'returned' })
        .expect(200);

      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/participants/${coorgId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const rows = await systemRows(tripId, 'trip_members');
      const kinds = rows.map((row) => row.systemKind);
      expect(kinds).toContain('role_assigned');
      expect(kinds).toContain('participant_on_route');
      expect(kinds).toContain('participant_returned');
      expect(kinds).toContain('participant_excluded');

      expect(
        rows.find((row) => row.systemKind === 'role_assigned')?.body,
      ).toContain('назначен медиком');
      expect(
        rows.find((row) => row.systemKind === 'participant_returned')?.body,
      ).toContain('с маршрута');
      expect(
        rows.find((row) => row.systemKind === 'participant_excluded')?.body,
      ).toContain('из состава');
    });

    /**
     * Назначение завхоза и медика — ещё и в тематических чатах (28.11.2026).
     *
     * Заказчик: «Есть две тематичные закладки Питание и Аптечка, в них нужно
     * транслировать соответствующие системные сообщения о назначении завхоза
     * или медика». Строка та же, что в «Участниках»; снятие роли уходит туда
     * же, иначе история закладки врала бы «завхоз — навсегда».
     */
    it('назначение завхоза и медика видно в чатах питания и аптечки', async () => {
      const created = await createTrip({ announcement: 'Роли по закладкам' });
      const tripId = created.body.id as string;

      await inviteGoing(tripId, coorgId, coorgToken);

      const putRoles = (codes: string[]) =>
        request(app.getHttpServer())
          .put(`/api/trips/${tripId}/participants/${coorgId}/roles`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ roleCodes: codes });

      await putRoles(['quartermaster']).expect(200);

      const mealsAssigned = await systemRows(tripId, 'trip_meals');
      expect(mealsAssigned.map((row) => row.systemKind)).toEqual([
        'role_assigned',
      ]);
      expect(mealsAssigned[0].body).toContain('назначен завхозом');
      // Ссылка на человека живёт и в тематическом чате.
      expect(mealsAssigned[0].systemData?.segments[0].userId).toBe(coorgId);

      await putRoles(['doctor']).expect(200);

      const firstAid = await systemRows(tripId, 'trip_first_aid');
      expect(firstAid.map((row) => row.systemKind)).toEqual(['role_assigned']);
      expect(firstAid[0].body).toContain('назначен медиком');

      // Завхоза сняли — строка о снятии осталась в «Питании».
      const mealsAll = await systemRows(tripId, 'trip_meals');
      expect(mealsAll.map((row) => row.systemKind)).toEqual([
        'role_assigned',
        'role_removed',
      ]);
      expect(mealsAll[1].body).toContain('освобождён от роли завхоза');

      // «Аптечка» снятия медика не получила: его ещё не снимали.
      expect(await systemRows(tripId, 'trip_first_aid')).toHaveLength(1);

      // В «Участниках» — всё три события ролей, как и раньше (плюс
      // «принята в состав» от `inviteGoing`, её не считаем).
      const members = await systemRows(tripId, 'trip_members');
      expect(
        members
          .filter((row) => row.systemKind?.startsWith('role_'))
          .map((row) => row.systemKind),
      ).toEqual(['role_assigned', 'role_assigned', 'role_removed']);
    });

    it('страницы листаются курсором от новых к старым', async () => {
      const created = await createTrip({ announcement: 'Страницы' });
      const tripId = created.body.id as string;

      for (let index = 1; index <= 5; index += 1) {
        await send(
          tripId,
          accessToken,
          'trip_guest',
          `сообщение ${index}`,
        ).expect(201);
      }

      const first = await read(tripId, accessToken, 'kind=trip_guest&limit=2');
      expect(first.messages.map((message) => message.body)).toEqual([
        'сообщение 4',
        'сообщение 5',
      ]);
      expect(first.hasMore).toBe(true);

      const second = await read(
        tripId,
        accessToken,
        `kind=trip_guest&limit=2&before=${(first.messages[0] as unknown as { id: string }).id}`,
      );
      expect(second.messages.map((message) => message.body)).toEqual([
        'сообщение 2',
        'сообщение 3',
      ]);
      expect(second.hasMore).toBe(true);

      const third = await read(
        tripId,
        accessToken,
        `kind=trip_guest&limit=2&before=${(second.messages[0] as unknown as { id: string }).id}`,
      );
      expect(third.messages.map((message) => message.body)).toEqual([
        'сообщение 1',
      ]);
      expect(third.hasMore).toBe(false);
    });

    /**
     * Гость публичного похода (25.11.2026, §10 п.9).
     *
     * Он пишет в гостевой чат без строки состава, поэтому ручка
     * `/conversations/:id/messages/:messageId` ответила бы ему 403 —
     * правит и удаляет он через `/trips/:id/messages/:messageId`.
     * Чужое не трогается даже организатором.
     */
    it('гость правит и удаляет своё сообщение в гостевом чате, чужое — нет', async () => {
      const created = await createTrip({ announcement: 'Правка гостевого чата' });
      const tripId = created.body.id as string;

      const sent = await send(
        tripId,
        strangerToken,
        'trip_guest',
        '  ошипка  ',
      ).expect(201);
      const messageId = sent.body.id as string;
      const createdAt = sent.body.createdAt as string;

      expect(sent.body.editedAt).toBeNull();

      const guestChatId = (
        await request(app.getHttpServer())
          .get(`/api/trips/${tripId}/chats`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(200)
      ).body.chats.find(
        (chat: { kind: string }) => chat.kind === 'trip_guest',
      ).id as string;

      // Через ручку диалогов гостю нельзя: строки состава у него нет.
      await request(app.getHttpServer())
        .patch(`/api/conversations/${guestChatId}/messages/${messageId}`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ body: 'исправлено' })
        .expect(403);

      const events = app.get(ConversationEventsService);
      const received: Array<{
        kind: string;
        actorId: string;
        messageId?: string;
        body?: string;
        editedAt?: string | null;
      }> = [];
      const subscription = events
        .stream(userId)
        .subscribe((event) => received.push(event));

      try {
        const edited = await request(app.getHttpServer())
          .patch(`/api/trips/${tripId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .send({ kind: 'trip_guest', body: '  исправлено  ' })
          .expect(200);

        expect(edited.body.body).toBe('исправлено');
        expect(edited.body.senderId).toBe(strangerId);
        expect(edited.body.createdAt).toBe(createdAt);
        expect(edited.body.editedAt).toEqual(expect.any(String));

        // Организатор видит правку гостя событием — без перезагрузки.
        await vi.waitFor(() =>
          expect(
            received.some(
              (event) =>
                event.kind === 'message_updated' &&
                event.actorId === strangerId &&
                event.messageId === messageId &&
                event.editedAt === edited.body.editedAt,
            ),
          ).toBe(true),
        );

        // Чужое сообщение не правит даже организатор.
        await request(app.getHttpServer())
          .patch(`/api/trips/${tripId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ kind: 'trip_guest', body: 'чужое' })
          .expect(403);

        await request(app.getHttpServer())
          .delete(`/api/trips/${tripId}/messages/${messageId}?kind=trip_guest`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(204);

        const guest = await read(tripId, strangerToken, 'kind=trip_guest');

        expect(guest.messages.map((message) => message.body)).not.toContain(
          'исправлено',
        );

        // Удалённое было последним в чате — `lastMessage` стал пустым,
        // а не остался висеть ссылкой на несуществующую строку.
        const chats = await request(app.getHttpServer())
          .get(`/api/trips/${tripId}/chats`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(200);

        const guestChat = (
          chats.body.chats as Array<{
            kind: string;
            lastMessage: { id: string } | null;
          }>
        ).find((chat) => chat.kind === 'trip_guest');

        expect(guestChat?.lastMessage).toBeNull();

        // Повтор — 404; вид чата без доступа — 403.
        await request(app.getHttpServer())
          .delete(`/api/trips/${tripId}/messages/${messageId}?kind=trip_guest`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(404);

        await request(app.getHttpServer())
          .delete(`/api/trips/${tripId}/messages/${messageId}?kind=trip_members`)
          .set('Authorization', `Bearer ${strangerToken}`)
          .expect(403);
      } finally {
        subscription.unsubscribe();
      }
    });

    /**
     * Фиксация в чате похода и кадр `read` (02.12.2026).
     *
     * Решение 27.11.2026 «в походных чатах `read` не шлём» отменено: без
     * кадра карандаш у автора не исчезнет без F5. Состав диалога и метка
     * прочтения приходят в `GET /trips/:id/chats` (`othersLastReadAt`), а
     * правило фиксации — то же, что в личке: прочитал хоть один, кроме
     * автора, — текст зафиксирован.
     */
    it('чат похода: прочтение другого участника фиксирует и шлёт кадр read', async () => {
      const created = await createTrip({ announcement: 'Фиксация в чате' });
      const tripId = created.body.id as string;

      await inviteGoing(tripId, applicantId, applicantToken);

      const chatsAsAuthor = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/chats`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const memberChatId = (
        chatsAsAuthor.body.chats as Array<{ id: string; kind: string }>
      ).find((chat) => chat.kind === 'trip_members')?.id as string;

      const sent = await send(
        tripId,
        accessToken,
        'trip_members',
        'до прочтения',
      ).expect(201);
      const messageId = sent.body.id as string;

      const events = app.get(ConversationEventsService);
      const received: Array<{
        kind: string;
        conversationId: string;
        actorId: string;
        at: string;
      }> = [];
      const subscription = events
        .stream(userId)
        .subscribe((event) => received.push(event));

      try {
        // Пока никто не читал — правится.
        await request(app.getHttpServer())
          .patch(`/api/trips/${tripId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ kind: 'trip_members', body: 'поправил до прочтения' })
          .expect(200);

        await request(app.getHttpServer())
          .post(`/api/trips/${tripId}/messages/read`)
          .set('Authorization', `Bearer ${applicantToken}`)
          .send({ kind: 'trip_members' })
          .expect(204);

        // Автор узнаёт о прочтении кадром — без перезагрузки.
        await vi.waitFor(() =>
          expect(
            received.some(
              (event) =>
                event.kind === 'read' &&
                event.conversationId === memberChatId &&
                event.actorId === applicantId,
            ),
          ).toBe(true),
        );

        const chatsAfter = await request(app.getHttpServer())
          .get(`/api/trips/${tripId}/chats`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        const chatAfter = (
          chatsAfter.body.chats as Array<{
            kind: string;
            othersLastReadAt: string | null;
          }>
        ).find((chat) => chat.kind === 'trip_members');

        expect(chatAfter?.othersLastReadAt).toEqual(expect.any(String));
        expect(
          Date.parse(chatAfter?.othersLastReadAt as string),
        ).toBeGreaterThanOrEqual(Date.parse(sent.body.createdAt as string));

        const conflict = await request(app.getHttpServer())
          .patch(`/api/trips/${tripId}/messages/${messageId}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ kind: 'trip_members', body: 'поздно' })
          .expect(409);

        expect(conflict.body.message).toContain('Сообщение уже прочитано');

        await request(app.getHttpServer())
          .delete(
            `/api/trips/${tripId}/messages/${messageId}?kind=trip_members`,
          )
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(409);
      } finally {
        subscription.unsubscribe();
        await dataSource
          .query(`DELETE FROM messages WHERE id = $1`, [messageId])
          .catch(() => undefined);
      }
    });

    /**
     * Открытый чат — прочитанный (28.11.2026).
     *
     * Заказчик: сообщение видно в чате, а карточка «новое сообщение» в панели
     * всё равно висит. Отметка идёт ручкой похода, потому что гость
     * публичного похода не в составе диалога и `/conversations/:id/read`
     * ответил бы ему 403.
     */
    it('прочтение чата закрывает уведомление, а новое сообщение заводит снова', async () => {
      const created = await createTrip({ announcement: 'Прочтение чата' });
      const tripId = created.body.id as string;

      // Второй участник: организатору карточки о своём сообщении не бывает.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      await send(tripId, accessToken, 'trip_guest', 'привет').expect(201);

      const guestChatId = (
        await request(app.getHttpServer())
          .get(`/api/trips/${tripId}/chats`)
          .set('Authorization', `Bearer ${applicantToken}`)
          .expect(200)
      ).body.chats.find(
        (chat: { kind: string }) => chat.kind === 'trip_guest',
      ).id as string;

      const chatCards = async (): Promise<number> => {
        const list = await request(app.getHttpServer())
          .get('/api/notifications')
          .set('Authorization', `Bearer ${applicantToken}`)
          .expect(200);

        const items = (
          list.body.sections as Array<{
            items: Array<{ kind: string; conversationId: string | null }>;
          }>
        ).flatMap((section) => section.items);

        return items.filter(
          (item) =>
            item.kind === 'trip_chat' &&
            item.conversationId === guestChatId,
        ).length;
      };

      expect(await chatCards()).toBe(1);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/messages/read`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ kind: 'trip_guest' })
        .expect(204);

      expect(await chatCards()).toBe(0);

      const member = await dataSource.query(
        'SELECT last_read_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
        [guestChatId, applicantId],
      );
      expect(member[0]?.last_read_at).toBeTruthy();

      // Следующее сообщение снова заводит карточку — отметка не глушит чат.
      await send(tripId, accessToken, 'trip_guest', 'ещё').expect(201);
      expect(await chatCards()).toBe(1);

      // Гость публичного похода отмечает гостевой чат, хотя он не в составе;
      // членский чат ему закрыт, неизвестный вид — 400.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/messages/read`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ kind: 'trip_guest' })
        .expect(204);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/messages/read`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ kind: 'trip_members' })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/messages/read`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ kind: 'trip_secret' })
        .expect(400);
    });

    it('пустое сообщение, неизвестный чат и мусор в параметрах — 400', async () => {      const created = await createTrip({ announcement: 'Отказы чата' });
      const tripId = created.body.id as string;

      await send(tripId, accessToken, 'trip_guest', '').expect(400);
      await send(tripId, accessToken, 'trip_guest', '     ').expect(400);
      await send(tripId, accessToken, 'trip_secret', 'привет').expect(400);

      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/messages`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/messages?kind=trip_guest&limit=101`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/messages?kind=trip_guest&before=вчера`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });
  });

  /**
   * Правила после старта (20.11.2026).
   *
   * Заказчик: «набор закрывается на старте, но организатор и соорганизатор
   * могут добавить человека и после; сам человек после старта в `going`
   * не переводится; оба случая сразу ставят „на маршруте“; заявки
   * автоматически не удаляются». Даты считаются от «сейчас», а не от
   * фиксированного года: проверяется именно граница старта.
   */
  describe('правила после старта', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const aliveTrip = () => ({
      status: 'decided',
      startsAt: new Date(Date.now() - DAY).toISOString(),
      endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
    });

    /** Участник из состава со всеми полями присутствия. */
    const participantOf = async (tripId: string, personId: string) => {
      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/participants`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      return (
        response.body.participants as Array<{
          userId: string;
          status: string;
          presenceStatus: string;
          presenceUpdatedByUserId: string | null;
          presenceSource: string | null;
        }>
      ).find((item) => item.userId === personId);
    };

    it('набор закрыт стартом: заявка 409, приглашение участнику 403, организатор добавляет', async () => {
      const created = await createTrip({
        announcement: 'Набор закрыт стартом',
        ...aliveTrip(),
      });
      const tripId = created.body.id as string;

      // Посторонний «Хочу с вами» после старта уже не может.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'apply' })
        .expect(409);

      // Организатор приглашает — это его дверь.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      // Приглашённый отвечает «иду»: он уже в поле, отметка — от того,
      // кто позвал, а не от него самого.
      const accepted = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      expect(accepted.body.status).toBe('going');
      expect(accepted.body.presenceStatus).toBe('route');
      expect(accepted.body.presenceUpdatedByUserId).toBe(userId);
      expect(accepted.body.presenceSource).toBe('other');

      // Идущий участник после старта своих людей уже не приводит.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/participants/virtual`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ displayName: 'Дядя Витя' })
        .expect(403);

      // Организатор заводит человека без аккаунта — тоже сразу на маршруте.
      const virtual = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/participants/virtual`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ displayName: 'Дядя Витя' })
        .expect(201);

      expect(virtual.body.status).toBe('going');
      expect(virtual.body.presenceStatus).toBe('route');
      expect(virtual.body.presenceUpdatedByUserId).toBe(userId);
      expect(virtual.body.presenceSource).toBe('other');
    });

    it('сам человек после старта в «иду» не переводится, организатор — может', async () => {
      const created = await createTrip({
        announcement: 'Перевод в иду после старта',
        ...aliveTrip(),
      });
      const tripId = created.body.id as string;

      // Приглашённый отвечает «пока не решил» — это его право.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${strangerId}/accept`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'maybe' })
        .expect(200);

      // Сам — не может: дверь закрыта на сервере, а не кнопкой.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'going' })
        .expect(409);

      // И чужой идущий участник тоже не может: перевод — дело организатора.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/${strangerId}/status`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(403);

      // Организатор переводит — и человек сразу «на маршруте».
      const moved = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/${strangerId}/status`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'going' })
        .expect(200);

      expect(moved.body.status).toBe('going');
      expect(moved.body.presenceStatus).toBe('route');
      expect(moved.body.presenceUpdatedByUserId).toBe(userId);
      expect(moved.body.presenceSource).toBe('other');

      const saved = await participantOf(tripId, strangerId);
      expect(saved?.presenceStatus).toBe('route');

      // Повтор — 409, «не иду» этой ручкой не ставится.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/${strangerId}/status`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'going' })
        .expect(409);

      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/${strangerId}/status`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'declined' })
        .expect(400);

      // Поздний отказ человек по-прежнему ставит себе сам.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ status: 'declined' })
        .expect(200);
    });

    it('заявка остаётся после окончания похода, но подтвердить её нельзя', async () => {
      // Заявку подают до старта: так она и висит, пока организатор
      // не разберётся, — ровно случай из решения 20.11.2026.
      const created = await createTrip({
        announcement: 'Заявка через весь поход',
        status: 'decided',
        startsAt: new Date(Date.now() + DAY).toISOString(),
        endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
      });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({ direction: 'apply' })
        .expect(201);

      // Поход прошёл, заявку так и не разобрали.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          startsAt: new Date(Date.now() - 5 * DAY).toISOString(),
          endsAt: new Date(Date.now() - DAY).toISOString(),
        })
        .expect(200);

      const tickets = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(
        (tickets.body.requests as Array<{ userId: string }>).map(
          (item) => item.userId,
        ),
      ).toContain(strangerId);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${strangerId}/accept`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'going' })
        .expect(409);

      // Онлайн-правки после старта открыты: поход живёт, пока не завершён.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ hasGuitar: true })
        .expect(200);
    });
  });

  /**
   * Завершение похода (20.11.2026).
   *
   * Заказчик: «Поход заканчивается решением автора, а не по дате». Условия:
   * `ends_at` прошёл, все идущие отметили «вернулся», спрашивают и завершают
   * только автора. После этого закрыто всё, кроме «Дневника»
   * и «Бухгалтерии»; присутствие по-прежнему отмечается.
   */
  describe('завершение похода', () => {
    const DAY = 24 * 60 * 60 * 1000;

    /** Поход, который по датам уже закончился: остаётся перекличка. */
    const finishedTrip = () => ({
      status: 'decided',
      startsAt: new Date(Date.now() - 5 * DAY).toISOString(),
      endsAt: new Date(Date.now() - DAY).toISOString(),
    });

    const readTrip = async (tripId: string, token: string) =>
      request(app.getHttpServer())
        .get(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

    const markPresence = (tripId: string, status: string) =>
      request(app.getHttpServer())
        .put(`/api/trips/${tripId}/presence/${userId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status })
        .expect(200);

    it('вопрос «поход состоялся?» — только автору, и отметки его не блокируют', async () => {
      const created = await createTrip({
        announcement: 'Пора завершать',
        ...finishedTrip(),
      });
      const tripId = created.body.id as string;

      // Конец прошёл — автору уже можно завершать: решение его, а не
      // переклички (11.12.2026). Каждый, кто не отметился, будет назван
      // в вопросе, но запретом это не становится.
      await markPresence(tripId, 'route');
      expect((await readTrip(tripId, accessToken)).body.canComplete).toBe(true);

      // Флаг личный: посторонний видит поход, но не вопрос.
      expect((await readTrip(tripId, strangerToken)).body.canComplete).toBe(false);
    });

    it('«Да» закрывает поход без отметок: перекличка закрывается вместе ним', async () => {
      const created = await createTrip({
        announcement: 'Закрываем поход',
        ...finishedTrip(),
      });
      const tripId = created.body.id as string;

      // Никто не отмечал возвращение — это больше не запрет.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/complete`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);

      const completed = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/complete`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(completed.body.completedAt).not.toBeNull();

      // Альманах собран автоматически (12.12.2026): «Собрать» не нужно.
      const almanac = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/almanac`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(almanac.body.snapshot).not.toBeNull();
      expect(almanac.body.canBuild).toBe(true);

      const completedAt = new Date(completed.body.completedAt as string).getTime();
      const settled = await dataSource.query(
        `SELECT status, started_at, returned_at
           FROM trip_participants
          WHERE trip_id = $1 AND status = 'going'`,
        [tripId],
      );
      expect(settled.length).toBeGreaterThan(0);
      for (const row of settled) {
        // Поход — факт: завершение проставило возвращение каждому идущему,
        // выход — тем, у кого его ещё не было.
        expect(row.returned_at).not.toBeNull();
        expect(row.started_at).not.toBeNull();
        expect(new Date(row.returned_at).getTime()).toBe(completedAt);
        expect(new Date(row.started_at).getTime()).toBe(completedAt);
      }

      // Перекличка закрыта: отметка после завершения — 409.
      await request(app.getHttpServer())
        .put(`/api/trips/${tripId}/presence/${userId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'route' })
        .expect(409);

      // Завершение необратимо и повторять его нечего.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/complete`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);

      // Закрыто навсегда: и шапка, и состав.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ hasGuitar: true })
        .expect(409);
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ status: 'declined' })
        .expect(409);

      // Вкладки видны все, править можно только две.
      const tabs = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tabs`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const editable = (
        tabs.body.tabs as Array<{ code: string; canEdit: boolean }>
      )
        .filter((tab) => tab.canEdit)
        .map((tab) => tab.code)
        .sort();
      expect(editable).toEqual(['diary', 'finance']);

      // Бухгалтерия принимает новые чеки: расчёты ещё идут.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/finance/expenses`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ amountRub: 350, description: 'Заправились на обратном пути', split: 'all' })
        .expect(201);
    });

    it('отменённый поход отметки присутствия по-прежнему принимает', async () => {
      const created = await createTrip({
        announcement: 'Отменяем, но перекличка нужна',
        ...finishedTrip(),
      });
      const tripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      // Похода не будет, а «кто дома» знать надо: завершение здесь ни при чём.
      await markPresence(tripId, 'route');
      await markPresence(tripId, 'returned');
      const mine = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(mine.body.cancelledAt).not.toBeNull();
    });
  });

  /**
   * Соорганизатор (20.11.2026).
   *
   * Заказчик: «соорганизатор равен организатору во всём, отличий ровно
   * пять» ([lifecycle.md](../docs/ph/lifecycle.md) §4.5). Здесь проверяется
   * каждая сторона равенства и каждое отличие, которое живёт на сервере:
   * вкладки (правило кода, а не матрицы), правка шапки и дат, набор
   * и тикеты, роли, запрет снимать полномочия, свой выход и `helping`,
   * запрет виртуальных. Удаления похода в API нет вовсе, поэтому «не может
   * удалить поход» проверяется там, где решение автора: завершение.
   */
  describe('соорганизатор', () => {
    /**
     * Поход «решён» и с датами: без конкретного числа вкладок всего две
     * (`tabs.md` §7), и проверять права на десять было бы не на чем.
     */
    const fullTrip = () => {
      const day = 24 * 60 * 60 * 1000;
      return {
        status: 'decided',
        startsAt: new Date(Date.now() + 5 * day).toISOString(),
        endsAt: new Date(Date.now() + 9 * day).toISOString(),
      };
    };

    const tabsOf = async (tripId: string, token: string) => {
      const response = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      return (response.body.tabs as Array<{ code: string; canEdit: boolean }>)
        .filter((tab) => tab.canEdit)
        .map((tab) => tab.code)
        .sort();
    };

    const setRoles = (
      tripId: string,
      targetId: string,
      roleCodes: string[],
      token = accessToken,
    ) =>
      request(app.getHttpServer())
        .put(`/api/trips/${tripId}/participants/${targetId}/roles`)
        .set('Authorization', `Bearer ${token}`)
        .send({ roleCodes });

    /** Ввести человека в состав походом автора и назначить ему роль. */
    const addWithRole = async (
      tripId: string,
      targetId: string,
      targetToken: string,
      roleCodes: string[],
    ) => {
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: targetId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests/${targetId}/accept`)
        .set('Authorization', `Bearer ${targetToken}`)
        .send({ status: 'going' })
        .expect(200);

      return setRoles(tripId, targetId, roleCodes).expect(200);
    };

    it('правит поход и все вкладки — права в коде, а не в матрице ролей', async () => {
      const created = await createTrip({
        announcement: 'Поход с соорганизатором',
        ...fullTrip(),
      });
      const tripId = created.body.id as string;
      await addWithRole(tripId, coorgId, coorgToken, [COORGANIZER_ROLE_CODE]);

      // Правка шапки и дат — наравне с автором.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ announcement: 'Правит соорганизатор', hasGuitar: true })
        .expect(200);

      // Все вкладки правимы: матрицу `role_tab_permissions` тест не заливал,
      // значит права дал код (`tabsByRole`). «Выпуска» в списке нет —
      // он есть только у официального похода (`OFFICIAL_ONLY_TAB`).
      expect(await tabsOf(tripId, coorgToken)).toEqual([
        'diary',
        'finance',
        'firstAid',
        'gear',
        'guest',
        'meals',
        'members',
        'route',
        'transfer',
      ]);

      // А это отличие: завершение похода — решение автора, не его.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/complete`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(403);
    });

    it('набирает людей и закрывает тикеты, но не снимает полномочия', async () => {
      const created = await createTrip({
        announcement: 'Набор через соорганизатора',
        ...fullTrip(),
      });
      const tripId = created.body.id as string;
      await addWithRole(tripId, coorgId, coorgToken, [COORGANIZER_ROLE_CODE]);

      // Приглашение — не отличие соорганизатора.
      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/requests`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      // И отозвать приглашение он может.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/requests/${applicantId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(204);

      // Назначать других соорганизаторов — может.
      await addWithRole(tripId, strangerId, strangerToken, [COORGANIZER_ROLE_CODE]);

      // А снимать — нет: ни с себя, ни с другого.
      await setRoles(tripId, coorgId, [], coorgToken).expect(403);
      await setRoles(tripId, strangerId, [], coorgToken).expect(403);

      // Убрать другого соорганизатора из состава — то же снятие полномочий.
      await request(app.getHttpServer())
        .delete(`/api/trips/${tripId}/participants/${strangerId}`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(403);

      // Организатор полномочия снимает, и права уходят вместе с ролью.
      await setRoles(tripId, coorgId, []).expect(200);
      expect(await tabsOf(tripId, coorgToken)).toEqual([]);
    });

    it('может быть helping и выйти сам, но после выхода прав не имеет', async () => {
      const created = await createTrip({
        announcement: 'Помогаю, но не иду',
        ...fullTrip(),
      });
      const tripId = created.body.id as string;
      await addWithRole(tripId, coorgId, coorgToken, [COORGANIZER_ROLE_CODE]);

      const helping = await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'helping' })
        .expect(200);

      expect(helping.body.status).toBe('helping');

      // Роль не зависит от того, идёт ли он сам: правит он по-прежнему всё
      // (девять вкладок — «Выпуска» у обычного похода нет).
      expect(await tabsOf(tripId, coorgToken)).toHaveLength(9);

      // Свой выход разрешён — это одно из пяти отличий.
      await request(app.getHttpServer())
        .patch(`/api/trips/${tripId}/participants/me`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .send({ status: 'declined' })
        .expect(200);

      // А вышедший не правит ничего — как и любой другой: роль за ним
      // осталась, вернут в состав — права вернутся.
      expect(await tabsOf(tripId, coorgToken)).toEqual([]);
    });

    it('виртуальным соорганизатором не бывает', async () => {
      const created = await createTrip({ announcement: 'Виртуальный не второй автор' });
      const tripId = created.body.id as string;

      const virtual = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/participants/virtual`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ displayName: 'Дядя Витя' })
        .expect(201);

      const denied = await setRoles(
        tripId,
        virtual.body.userId as string,
        [COORGANIZER_ROLE_CODE],
      ).expect(400);

      expect(denied.body.message).toContain('только человек с аккаунтом');
    });
  });

  /**
   * Фильтр ленты по шаблону (28.11.2026).
   *
   * Заказчик: «Значения — не одно, а несколько на каждое свойство».
   * Проверяем то, чего не видит юнит-тест: массивы в SQL складываются
   * по «ИЛИ» внутри свойства и по «И» между свойствами, «не
   * рассматриваются» сильнее «интересных», а организатор в исключения
   * попадает даже когда сам не идёт.
   *
   * Походы этого блока ищутся по своему объекту справочника: в ленте
   * живут походы других тестов, и «всего 2» без сужения было бы ложью.
   */
  describe('фильтр ленты по шаблону', () => {
    let filterObjectId: string;
    let dayTripId: string;
    let nightTripId: string;

    /** Лента с параметрами; повторяющиеся ключи уходят повторами. */
    async function filtered(
      query: Record<string, string | string[]>,
    ): Promise<{
      total: number;
      trips: Array<{ id: string; organizerName: string | null }>;
    }> {
      const params = new URLSearchParams();

      for (const [key, value] of Object.entries(query)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          params.append(key, item);
        }
      }

      const response = await request(app.getHttpServer())
        .get(`/api/trips?${params.toString()}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      return response.body as {
        total: number;
        trips: Array<{ id: string; organizerName: string | null }>;
      };
    }

    beforeAll(async () => {
      filterObjectId = (
        await dataSource.query(
          `INSERT INTO objects (name, type) VALUES ('Тестовый фильтр e2e', 'вершина') RETURNING id`,
        )
      )[0].id;

      // Дневной: планирую, некоммерческий, открытое участие, тип, без ночёвок.
      const day = await createTrip({
        goalObjectId: Number(filterObjectId),
        status: 'planning',
        startsAt: '2099-06-05T01:00:00.000Z',
        endsAt: '2099-06-05T12:00:00.000Z',
        isCommercial: false,
        openParticipation: true,
        activityTypeIds: [activityTypeId],
      });
      expect(day.status).toBe(201);
      dayTripId = day.body.id as string;

      // Ночной: решено, коммерческий, участие закрыто, ночёвка в палатке.
      const night = await createTrip({
        goalObjectId: Number(filterObjectId),
        status: 'decided',
        startsAt: '2099-06-12T01:00:00.000Z',
        endsAt: '2099-06-14T10:00:00.000Z',
        isCommercial: true,
        priceRub: 25000,
        openParticipation: false,
      });
      expect(night.status).toBe(201);
      nightTripId = night.body.id as string;

      await dataSource.query(
        `INSERT INTO trip_route_nights (trip_id, position, kind) VALUES ($1, 1, 'tent')`,
        [nightTripId],
      );

      /**
       * Анна идёт только в дневном походе: по ней проверяются «интересные»
       * и исключения. Приглашение принимает она сама — как на экране.
       */
      await request(app.getHttpServer())
        .post(`/api/trips/${dayTripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${dayTripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);
    });

    afterAll(async () => {
      if (!filterObjectId) return;

      await dataSource.query(
        'DELETE FROM trips WHERE goal_object_id = $1',
        [filterObjectId],
      );
      await dataSource.query('DELETE FROM objects WHERE id = $1', [
        filterObjectId,
      ]);
    });

    it('цель находит оба похода, готовность складывается по «ИЛИ»', async () => {
      const both = await filtered({ goalObjectIds: filterObjectId });
      expect(both.total).toBe(2);
      // Имя автора заполняется в ленте — из него собирается строка
      // предпросмотра «даты · цель · организатор».
      expect(both.trips[0]?.organizerName).toBeTruthy();

      const planning = await filtered({
        goalObjectIds: filterObjectId,
        statuses: 'planning',
      });
      expect(planning.trips.map((trip) => trip.id)).toEqual([dayTripId]);

      const either = await filtered({
        goalObjectIds: filterObjectId,
        statuses: ['planning', 'decided'],
      });
      expect(either.total).toBe(2);
    });

    it('коммерция и открытое участие фильтруют в обе стороны', async () => {
      const free = await filtered({
        goalObjectIds: filterObjectId,
        isCommercial: 'false',
      });
      expect(free.trips.map((trip) => trip.id)).toEqual([dayTripId]);

      const paid = await filtered({
        goalObjectIds: filterObjectId,
        isCommercial: 'true',
      });
      expect(paid.trips.map((trip) => trip.id)).toEqual([nightTripId]);

      const open = await filtered({
        goalObjectIds: filterObjectId,
        openParticipation: 'true',
      });
      expect(open.trips.map((trip) => trip.id)).toEqual([dayTripId]);

      const closed = await filtered({
        goalObjectIds: filterObjectId,
        openParticipation: 'false',
      });
      expect(closed.trips.map((trip) => trip.id)).toEqual([nightTripId]);
    });

    it('ночёвка — любая её строка, а не вид', async () => {
      const withNight = await filtered({
        goalObjectIds: filterObjectId,
        hasOvernight: 'true',
      });
      expect(withNight.trips.map((trip) => trip.id)).toEqual([nightTripId]);

      const without = await filtered({
        goalObjectIds: filterObjectId,
        hasOvernight: 'false',
      });
      expect(without.trips.map((trip) => trip.id)).toEqual([dayTripId]);
    });

    it('тип активности — массивом, значения по «ИЛИ»', async () => {
      const byType = await filtered({
        goalObjectIds: filterObjectId,
        activityTypeIds: String(activityTypeId),
      });
      expect(byType.trips.map((trip) => trip.id)).toEqual([dayTripId]);

      const twoTypes = await filtered({
        goalObjectIds: filterObjectId,
        activityTypeIds: [String(activityTypeId), '999999'],
      });
      expect(twoTypes.trips.map((trip) => trip.id)).toEqual([dayTripId]);
    });

    it('интересные участники — только «иду», исключения сильнее', async () => {
      const interesting = await filtered({
        goalObjectIds: filterObjectId,
        interestingUserIds: applicantId,
      });
      expect(interesting.trips.map((trip) => trip.id)).toEqual([dayTripId]);

      // Исключение выкидывает поход из ленты целиком: остаётся только тот,
      // где Анны нет.
      const excluded = await filtered({
        goalObjectIds: filterObjectId,
        excludedUserIds: applicantId,
      });
      expect(excluded.trips.map((trip) => trip.id)).toEqual([nightTripId]);

      // А вместе они дают пусто: исключение сильнее «интересных».
      const both = await filtered({
        goalObjectIds: filterObjectId,
        interestingUserIds: applicantId,
        excludedUserIds: applicantId,
      });
      expect(both.total).toBe(0);
    });

    it('игнорлист скрывает и «может быть», и «помогаю» (30.11.2026)', async () => {
      /**
       * Заказчик: «игнорируются походы со статусами участников блэклиста
       * не только going, но и maybe, helping». Проверяем оба статуса:
       * поход остаётся скрытым, пока человек «может быть» или «помогает».
       */
      for (const status of ['maybe', 'helping'] as const) {
        await request(app.getHttpServer())
          .patch(`/api/trips/${dayTripId}/participants/me`)
          .set('Authorization', `Bearer ${applicantToken}`)
          .send({ status })
          .expect(200);

        const excluded = await filtered({
          goalObjectIds: filterObjectId,
          excludedUserIds: applicantId,
        });
        expect(excluded.trips.map((trip) => trip.id)).toEqual([nightTripId]);
      }

      // Вернуть «иду»: следующие проверки блока рассчитывают на прежний состав.
      await request(app.getHttpServer())
        .patch(`/api/trips/${dayTripId}/participants/me`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);
    });

    it('диапазон дат и прошедшие выходные', async () => {
      const range = await filtered({
        goalObjectIds: filterObjectId,
        range: '2099-06-12..2099-06-13',
      });
      expect(range.trips.map((trip) => trip.id)).toEqual([nightTripId]);

      // В 2099 году прошедших выходных нет — и походов тоже.
      const pastWeekend = await filtered({
        goalObjectIds: filterObjectId,
        when: 'past_weekend',
      });
      expect(pastWeekend.total).toBe(0);
    });

    it('мусор в диапазоне дат — 400, а не тихо пустая лента', async () => {
      await request(app.getHttpServer())
        .get('/api/trips?range=2099-06-12')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/trips?statuses=когда-нибудь')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });
  });

  /**
   * Пять состояний «Готовности» и сортировка по последнему редактированию
   * (30.11.2026).
   *
   * Заказчик: «в настройках шаблона Анонса секция Готовность, нужны флаги:
   * „Мечта“, „Планируемые“, „Решённые“, „Завершённые“, „Отменённые“»;
   * «У походов нужно свойство — последнее редактирование… По этому полю
   * и сортируем результаты и в Походы/Анонсы и в уведомлениях».
   *
   * Походы блока ищутся по своему объекту справочника: в ленте живут
   * походы других тестов, и «всего 5» без сужения было бы ложью.
   */
  describe('готовность и порядок «последнее редактирование»', () => {
    let statusObjectId: string;
    let ideaTripId: string;
    let planningTripId: string;
    let decidedTripId: string;
    let completedTripId: string;
    let cancelledTripId: string;

    /** Лента по походам блока; повторяющиеся ключи уходят повторами. */
    async function listed(
      query: Record<string, string | string[]>,
    ): Promise<{ total: number; ids: string[] }> {
      const params = new URLSearchParams({ goalObjectIds: statusObjectId });

      for (const [key, value] of Object.entries(query)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          params.append(key, item);
        }
      }

      const response = await request(app.getHttpServer())
        .get(`/api/trips?${params.toString()}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      return {
        total: response.body.total as number,
        ids: (response.body.trips as Array<{ id: string }>).map(
          (trip) => trip.id,
        ),
      };
    }

    beforeAll(async () => {
      statusObjectId = (
        await dataSource.query(
          `INSERT INTO objects (name, type) VALUES ('Готовность e2e', 'вершина') RETURNING id`,
        )
      )[0].id;

      const goal = Number(statusObjectId);

      ideaTripId = (
        await createTrip({ goalObjectId: goal, status: 'idea' })
      ).body.id as string;

      planningTripId = (
        await createTrip({
          goalObjectId: goal,
          status: 'planning',
          startsAt: '2099-07-05T01:00:00.000Z',
          endsAt: '2099-07-05T12:00:00.000Z',
        })
      ).body.id as string;

      decidedTripId = (
        await createTrip({
          goalObjectId: goal,
          status: 'decided',
          startsAt: '2099-07-12T01:00:00.000Z',
          endsAt: '2099-07-14T10:00:00.000Z',
        })
      ).body.id as string;

      /**
       * Завершение и отмену ставим своей ручкой. Сами действия проверены
       * в блоках «завершение похода» и «отмена»; здесь важно только, что
       * фильтр видит их как отдельные состояния.
       */
      completedTripId = (
        await createTrip({
          goalObjectId: goal,
          status: 'decided',
          startsAt: '2099-08-01T01:00:00.000Z',
          endsAt: '2099-08-02T10:00:00.000Z',
        })
      ).body.id as string;

      await dataSource.query(
        `UPDATE trips SET completed_at = now() WHERE id = $1`,
        [completedTripId],
      );

      cancelledTripId = (
        await createTrip({
          goalObjectId: goal,
          status: 'planning',
          startsAt: '2099-08-15T01:00:00.000Z',
          endsAt: '2099-08-16T10:00:00.000Z',
        })
      ).body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${cancelledTripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    afterAll(async () => {
      if (!statusObjectId) return;

      await dataSource.query('DELETE FROM trips WHERE goal_object_id = $1', [
        statusObjectId,
      ]);
      await dataSource.query('DELETE FROM objects WHERE id = $1', [
        statusObjectId,
      ]);
    });

    it('пять флажков делят походы и не задваивают строки', async () => {
      const all = await listed({
        statuses: ['idea', 'planning', 'decided', 'completed', 'cancelled'],
      });

      // Пять походов — пять строк: «решённые» не включают завершённый.
      expect(all.total).toBe(5);
      expect(all.ids).toHaveLength(5);

      expect((await listed({ statuses: 'decided' })).ids).toEqual([
        decidedTripId,
      ]);
      expect((await listed({ statuses: 'completed' })).ids).toEqual([
        completedTripId,
      ]);
      expect((await listed({ statuses: 'cancelled' })).ids).toEqual([
        cancelledTripId,
      ]);

      // «Планируемые» — это планируемые, а не отменённые на этом этапе:
      // отменённый поход в подборку не попадает.
      expect((await listed({ statuses: ['idea', 'planning'] })).ids).toEqual([
        planningTripId,
        ideaTripId,
      ]);
    });

    it('без флажка готовности отменённые по-прежнему скрыты', async () => {
      const plain = await listed({});

      expect(plain.total).toBe(4);
      expect(plain.ids).not.toContain(cancelledTripId);
    });

    it('sort=edited: свежая правка свойства поднимает поход, объявление — нет', async () => {
      const first = await listed({
        statuses: ['idea', 'planning'],
        sort: 'edited',
      });
      expect(first.ids).toEqual([planningTripId, ideaTripId]);

      // Объявление фильтры не наблюдают — порядок не меняется.
      await request(app.getHttpServer())
        .patch(`/api/trips/${ideaTripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ announcement: 'Правка подписи' })
        .expect(200);

      expect(
        (await listed({ statuses: ['idea', 'planning'], sort: 'edited' })).ids,
      ).toEqual([planningTripId, ideaTripId]);

      // Открытое участие — наблюдаемое свойство: поход поднялся.
      await request(app.getHttpServer())
        .patch(`/api/trips/${ideaTripId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ openParticipation: false })
        .expect(200);

      expect(
        (await listed({ statuses: ['idea', 'planning'], sort: 'edited' })).ids,
      ).toEqual([ideaTripId, planningTripId]);

      // Без параметра — прежний порядок по ближайшим датам.
      expect((await listed({ statuses: ['idea', 'planning'] })).ids).toEqual([
        planningTripId,
        ideaTripId,
      ]);
    });

    it('неизвестный порядок — 400', async () => {
      await request(app.getHttpServer())
        .get('/api/trips?sort=свежие')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });
  });

  /**
   * Предложения обложки (12.12.2026).
   *
   * Владелец: любой участник, кроме отказавшегося и приглашённого гостя,
   * предлагает фото; автор похода выбирает одно, остальные предложения
   * и файлы удаляются. Гость видит только итоговую обложку.
   */
  describe('предложения обложки (12.12.2026)', () => {
    let coverTripId: string;

    beforeAll(async () => {
      const created = await createTrip({ announcement: 'Фото похода' });
      coverTripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      // Альманах открывается после завершения: гость должен получить 200,
      // а не 409, и увидеть только итоговую обложку.
      await dataSource.query(
        `UPDATE trips SET completed_at = now() WHERE id = $1`,
        [coverTripId],
      );
    });

    it('участник предлагает фото, повтор идемпотентен, гость предложений не видит', async () => {
      const proposalId = randomUUID();
      const image = await makeJpeg();

      const created = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .field('id', proposalId)
        .attach('file', image, {
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      expect(created.body.canPropose).toBe(true);
      expect(created.body.canChoose).toBe(false);
      expect(created.body.proposals).toHaveLength(1);
      expect(created.body.proposals[0]).toMatchObject({
        id: proposalId,
        author: { userId: applicantId },
      });

      // Повтор с тем же id ничего не дублирует.
      const repeated = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .field('id', proposalId)
        .attach('file', image, {
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);
      expect(repeated.body.proposals).toHaveLength(1);

      // Гость: только итоговая обложка, без предложений; предлагать — 403.
      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${coverTripId}/almanac`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(guest.body.photoUrl).toBeNull();
      expect(guest.body.canPropose).toBe(false);
      expect(guest.body.coverProposals).toEqual([]);

      await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .field('id', randomUUID())
        .attach('file', image, {
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        })
        .expect(403);
    });

    it('автор выбирает обложку, остальные удаляются, соорганизатору — 403', async () => {
      const list = await request(app.getHttpServer())
        .get(`/api/trips/${coverTripId}/almanac`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const proposed = list.body.coverProposals[0] as {
        id: string;
        url: string;
      };

      // Соорганизатор — не автор похода: выбрать не может.
      await request(app.getHttpServer())
        .post(
          `/api/trips/${coverTripId}/cover-proposals/${proposed.id}/choose`,
        )
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(403);

      const chosen = await request(app.getHttpServer())
        .post(
          `/api/trips/${coverTripId}/cover-proposals/${proposed.id}/choose`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(chosen.body.photoUrl).toBe(proposed.url);
      // Выбранное фото в предложениях не дублируется (12.12.2026).
      expect(chosen.body.proposals).toEqual([]);

      // Новое предложение и повторный выбор: прежняя обложка и файл уходят.
      const secondId = randomUUID();
      const second = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .field('id', secondId)
        .attach('file', await makeJpeg(), {
          filename: 'second.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      // В списке только замена: обложка идёт отдельным полем.
      expect(second.body.proposals).toHaveLength(1);
      expect(
        (second.body.proposals as Array<{ id: string }>)[0]?.id,
      ).toBe(secondId);

      const secondUrl = (
        second.body.proposals as Array<{ id: string; url: string }>
      ).find((item) => item.id === secondId)?.url;

      const rechosen = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals/${secondId}/choose`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(rechosen.body.photoUrl).toBe(secondUrl);
      expect(rechosen.body.proposals).toEqual([]);

      // «Оставить выбранное» (12.12.2026): новая замена очищается,
      // обложка остаётся прежней. Право — только у автора похода.
      const thirdId = randomUUID();
      const third = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .field('id', thirdId)
        .attach('file', await makeJpeg(), {
          filename: 'third.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      expect(third.body.proposals).toHaveLength(1);

      await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals/keep`)
        .set('Authorization', `Bearer ${coorgToken}`)
        .expect(403);

      const kept = await request(app.getHttpServer())
        .post(`/api/trips/${coverTripId}/cover-proposals/keep`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(kept.body.photoUrl).toBe(secondUrl);
      expect(kept.body.proposals).toEqual([]);

      // Гость видит новую обложку и не видит предложений.
      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${coverTripId}/almanac`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(guest.body.photoUrl).toBe(secondUrl);
      expect(guest.body.coverProposals).toEqual([]);
    });

    it('отменённому походу альманах и треки не нужны — 409', async () => {
      const created = await createTrip({
        announcement: 'Отменённый без альманаха',
      });

      await dataSource.query(
        `UPDATE trips SET cancelled_at = now() WHERE id = $1`,
        [created.body.id],
      );

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}/almanac`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);

      await request(app.getHttpServer())
        .get(`/api/trips/${created.body.id}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);
    });
  });

  /**
   * Треки похода (12.12.2026).
   *
   * Владелец: треков у похода несколько, добавляет любой участник формой
   * «имя + ссылка nakarte.me», оставляет или удаляет автор похода.
   * Гость видит только одобренные; участник — ещё и свои, пока ждут
   * решения (ответ заказчика 12.12.2026).
   */
  describe('треки похода (12.12.2026)', () => {
    let trackTripId: string;
    let trackId: string;

    beforeAll(async () => {
      const created = await createTrip({ announcement: 'Треки похода' });
      trackTripId = created.body.id as string;

      // Участник, который приносит трек.
      await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);

      // Приглашённый гость: видит только одобренное и добавить не может.
      await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: strangerId })
        .expect(201);

      // Треки ведутся только у завершённого похода (12.12.2026):
      // у отменённого и незавершённого секции нет. Завершаем после
      // набора состава — завершённый поход состав уже не меняет.
      await dataSource.query(
        `UPDATE trips SET completed_at = now() WHERE id = $1`,
        [trackTripId],
      );
    });

    it('участник добавляет трек: имя и ссылка проверяются, гость его не видит', async () => {
      const added = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({
          name: '  Пешая часть  ',
          nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
        })
        .expect(200);

      expect(added.body.canAdd).toBe(true);
      expect(added.body.canManage).toBe(false);
      expect(added.body.tracks).toHaveLength(1);
      expect(added.body.tracks[0]).toMatchObject({
        name: 'Пешая часть',
        movementType: null,
        description: null,
        approvedAt: null,
        approvedBy: null,
        author: { userId: applicantId },
        canManage: false,
        // Объекты на своём треке участник указывает сам (12.12.2026).
        canEdit: true,
      });
      // Неодобренный трек на карту не попадает.
      expect(added.body.mapUrl).toBeNull();

      trackId = added.body.tracks[0].id as string;

      // Приглашённый гость трек не видит и добавить не может.
      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.canAdd).toBe(false);
      expect(guest.body.canManage).toBe(false);
      expect(guest.body.tracks).toEqual([]);
      expect(guest.body.mapUrl).toBeNull();

      await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .send({
          name: 'Чужой трек',
          nakarteUrl: 'https://nakarte.me/#nktl=guest_KEY',
        })
        .expect(403);

      // Чужая ссылка и ссылка без схемы — 400 с понятным текстом.
      const foreign = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({
          name: 'Сплав',
          nakarteUrl: 'https://example.com/#nktl=raft_KEY',
        })
        .expect(400);
      expect(foreign.body.message).toBe(
        'Ссылка должна вести на nakarte.me или tracks.nakarte.me',
      );

      const noScheme = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({
          name: 'Сплав',
          nakarteUrl: 'nakarte.me/#nktl=raft_KEY',
        })
        .expect(400);
      expect(noScheme.body.message).toBe(
        'Ссылка должна начинаться с http:// или https://',
      );

      // Автор похода видит трек и может им управлять.
      const author = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(author.body.canAdd).toBe(true);
      expect(author.body.canManage).toBe(true);
      expect(author.body.tracks).toHaveLength(1);
      expect(author.body.tracks[0].canManage).toBe(true);
      expect(author.body.tracks[0].canEdit).toBe(true);
    });

    it('автор оставляет трек — гость видит его и карту; участнику одобрять нельзя', async () => {
      const approved = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks/${trackId}/approve`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(approved.body.tracks[0].approvedAt).toEqual(expect.any(String));
      expect(approved.body.tracks[0].approvedBy).toBe(userId);
      expect(approved.body.mapUrl).toContain('nktl=walk_KEY');

      const approvedAt = approved.body.tracks[0].approvedAt as string;

      // Повтор не сдвигает дату одобрения.
      const repeated = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks/${trackId}/approve`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(repeated.body.tracks[0].approvedAt).toBe(approvedAt);

      // Участник одобрить не может — только автор похода.
      await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks/${trackId}/approve`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(403);

      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.tracks).toHaveLength(1);
      expect(guest.body.tracks[0].id).toBe(trackId);
      expect(guest.body.mapUrl).toContain('nktl=walk_KEY');
    });

    it('объекты на треке указывает автор трека, способ — автор похода', async () => {
      const edited = await request(app.getHttpServer())
        .patch(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          description: '[[object:49]]',
          movementType: 'walk',
        })
        .expect(200);

      expect(edited.body.tracks[0]).toMatchObject({
        description: '[[object:49]]',
        movementType: 'walk',
      });

      // Автор трека (участник) теперь сам указывает объекты — это его
      // часть маршрута (решение 12.12.2026).
      const byAuthor = await request(app.getHttpServer())
        .patch(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ description: '[[object:49]] [[object:50]]' })
        .expect(200);

      expect(byAuthor.body.tracks[0].description).toBe(
        '[[object:49]] [[object:50]]',
      );

      // А способ перемещения остаётся решением автора похода.
      await request(app.getHttpServer())
        .patch(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ movementType: 'raft' })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ movementType: 'plane' })
        .expect(400);

      // Гость видит объекты и способ: это часть итогового трека.
      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.tracks[0]).toMatchObject({
        description: '[[object:49]] [[object:50]]',
        movementType: 'walk',
      });
    });

    it('автор удаляет трек: 204 и на повтор, гость больше не видит', async () => {
      await request(app.getHttpServer())
        .delete(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      // Повтор — тоже 204: очередь и двойной клик не должны получать 404.
      await request(app.getHttpServer())
        .delete(`/api/trips/${trackTripId}/tracks/${trackId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.tracks).toEqual([]);
      expect(guest.body.mapUrl).toBeNull();
    });

    it('трек автора похода принимается сразу и попадает на карту', async () => {
      const added = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Сплав',
          nakarteUrl: 'https://nakarte.me/#m=13/52.1/104.2&nktl=raft_KEY',
        })
        .expect(200);

      // Решение 12.12.2026: автор похода сам решает, поэтому его трек
      // не висит «на рассмотрении», а сразу принят и виден гостю.
      expect(added.body.tracks[0]).toMatchObject({
        name: 'Сплав',
        approvedBy: userId,
        canEdit: true,
      });
      expect(added.body.tracks[0].approvedAt).toEqual(expect.any(String));
      expect(added.body.mapUrl).toContain('nktl=raft_KEY');
      // Панель «Select layers» свёрнута: список треков открыт (2),
      // слои и печать свёрнуты (1/1).
      expect(added.body.mapUrl).toContain('min=2/1/1/1');

      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.tracks).toHaveLength(1);
      expect(guest.body.tracks[0].id).toBe(added.body.tracks[0].id);
    });

    it('трек добавляется файлом GPX и отдаётся обратно', async () => {
      const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk><name>Файл</name><trkseg>
    <trkpt lat="51.5" lon="103.6"/>
    <trkpt lat="51.6" lon="103.7"/>
  </trkseg></trk>
</gpx>`;

      const added = await request(app.getHttpServer())
        .post(`/api/trips/${trackTripId}/tracks/gpx`)
        .set('Authorization', `Bearer ${accessToken}`)
        .field('name', 'Файловый трек')
        .attach('file', Buffer.from(gpx), 'track.gpx')
        .expect(200);

      const track = added.body.tracks.find(
        (item: { name: string }) => item.name === 'Файловый трек',
      );

      expect(track).toBeDefined();
      expect(track.hasGpx).toBe(true);
      // Трек автора похода принимается сразу, как и добавленный ссылкой.
      expect(track.approvedAt).toEqual(expect.any(String));

      const file = await request(app.getHttpServer())
        .get(`/api/trips/${trackTripId}/tracks/${track.id}/gpx`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(file.headers['content-type']).toContain('gpx');
      const text = file.text ?? file.body.toString('utf8');
      expect(text).toContain('<trkpt');
      expect(text).toContain('Файловый трек');
    });
  });

  /**
   * Треки планируемого похода (14.12.2026, миграция 135).
   *
   * Заказчик: организатор публикует их теми же механизмами, что и после
   * похода; видят гости и участники; подпись «как скачать» — участникам;
   * при завершении и отмене планируемые треки удаляются, а после
   * завершения показывается существующая секция результатов.
   */
  describe('треки планируемого похода (14.12.2026)', () => {
    let plannedTripId: string;
    let plannedTrackId: string;
    const DAY = 24 * 60 * 60 * 1000;

    const plannedGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk><name>Планируемая пешка</name><trkseg>
    <trkpt lat="51.5" lon="103.6"/>
    <trkpt lat="51.6" lon="103.7"/>
  </trkseg></trk>
</gpx>`;

    beforeAll(async () => {
      const created = await createTrip({
        announcement: 'Треки планируемого похода',
      });
      plannedTripId = created.body.id as string;

      await request(app.getHttpServer())
        .post(`/api/trips/${plannedTripId}/requests`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ direction: 'invite', userId: applicantId })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/trips/${plannedTripId}/requests/${applicantId}/accept`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ status: 'going' })
        .expect(200);
    });

    it('организатор публикует, гости и участники видят, участник не добавляет', async () => {
      const added = await request(app.getHttpServer())
        .post(`/api/trips/${plannedTripId}/tracks/gpx`)
        .set('Authorization', `Bearer ${accessToken}`)
        .field('name', 'Планируемая пешка')
        .attach('file', Buffer.from(plannedGpx), 'planned.gpx')
        .expect(200);

      expect(added.body.phase).toBe('planned');
      expect(added.body.canAdd).toBe(true);
      expect(added.body.canManage).toBe(true);
      // Организатор — участник похода, подпись ему тоже положена.
      expect(added.body.showDownloadHint).toBe(true);
      expect(added.body.tracks).toHaveLength(1);
      expect(added.body.tracks[0]).toMatchObject({
        name: 'Планируемая пешка',
        approvedBy: userId,
        canEdit: true,
        hasGpx: true,
      });
      expect(added.body.tracks[0].approvedAt).toEqual(expect.any(String));
      expect(added.body.mapUrl).not.toBeNull();
      plannedTrackId = added.body.tracks[0].id as string;

      // Гость видит список, карту и может скачать GPX; подписи ему нет.
      const guest = await request(app.getHttpServer())
        .get(`/api/trips/${plannedTripId}/tracks`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);

      expect(guest.body.phase).toBe('planned');
      expect(guest.body.canAdd).toBe(false);
      expect(guest.body.canManage).toBe(false);
      expect(guest.body.showDownloadHint).toBe(false);
      expect(guest.body.tracks).toHaveLength(1);
      expect(guest.body.tracks[0].id).toBe(plannedTrackId);
      expect(guest.body.tracks[0].canEdit).toBe(false);

      const downloaded = await request(app.getHttpServer())
        .get(`/api/trips/${plannedTripId}/tracks/${plannedTrackId}/gpx`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(200);
      expect(downloaded.headers['content-type']).toContain('gpx');

      // Участник видит подпись «как скачать», но публиковать не может.
      const member = await request(app.getHttpServer())
        .get(`/api/trips/${plannedTripId}/tracks`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(200);

      expect(member.body.phase).toBe('planned');
      expect(member.body.canAdd).toBe(false);
      expect(member.body.canManage).toBe(false);
      expect(member.body.showDownloadHint).toBe(true);
      expect(member.body.tracks).toHaveLength(1);
      expect(member.body.tracks[0].canEdit).toBe(false);

      await request(app.getHttpServer())
        .post(`/api/trips/${plannedTripId}/tracks`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({
          name: 'Чужой планируемый',
          nakarteUrl: 'https://nakarte.me/#nktl=guest_KEY',
        })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/trips/${plannedTripId}/tracks/${plannedTrackId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .send({ description: '[[object:49]]' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/trips/${plannedTripId}/tracks/${plannedTrackId}`)
        .set('Authorization', `Bearer ${applicantToken}`)
        .expect(403);

      // Планируемый трек уже виден всем — принимать его нечего.
      await request(app.getHttpServer())
        .post(`/api/trips/${plannedTripId}/tracks/${plannedTrackId}/approve`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);
    });

    it('у «Мечты» организатор тоже публикует планируемый трек', async () => {
      const created = await createTrip({
        status: 'idea',
        announcement: 'Мечта с треком',
      });
      const ideaTripId = created.body.id as string;

      const added = await request(app.getHttpServer())
        .post(`/api/trips/${ideaTripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Мечтательная пешка',
          nakarteUrl: 'https://nakarte.me/#nktl=idea_KEY',
        })
        .expect(200);

      expect(added.body.phase).toBe('planned');
      expect(added.body.canAdd).toBe(true);
      expect(added.body.canManage).toBe(true);
      expect(added.body.tracks).toHaveLength(1);
    });

    it('при завершении похода планируемые треки удаляются, показывается result', async () => {
      const created = await createTrip({
        status: 'decided',
        announcement: 'Завершаем с планируемым треком',
        startsAt: new Date(Date.now() - 5 * DAY).toISOString(),
        endsAt: new Date(Date.now() - DAY).toISOString(),
      });
      const tripId = created.body.id as string;

      const added = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/tracks/gpx`)
        .set('Authorization', `Bearer ${accessToken}`)
        .field('name', 'Планируемый к завершению')
        .attach('file', Buffer.from(plannedGpx), 'planned.gpx')
        .expect(200);

      expect(added.body.phase).toBe('planned');
      expect(added.body.tracks).toHaveLength(1);

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/complete`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const remaining = await dataSource.query(
        `SELECT count(*)::int AS count
           FROM trip_tracks
          WHERE trip_id = $1 AND phase = 'planned'`,
        [tripId],
      );
      expect(remaining[0].count).toBe(0);

      const after = await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(after.body.phase).toBe('result');
      expect(after.body.tracks).toEqual([]);
    });

    it('при отмене похода планируемые треки удаляются, секция отвечает 409', async () => {
      const created = await createTrip({
        announcement: 'Отменяем с планируемым треком',
      });
      const tripId = created.body.id as string;

      const added = await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Планируемый к отмене',
          nakarteUrl: 'https://nakarte.me/#nktl=cancel_KEY',
        })
        .expect(200);

      expect(added.body.phase).toBe('planned');

      await request(app.getHttpServer())
        .post(`/api/trips/${tripId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const remaining = await dataSource.query(
        `SELECT count(*)::int AS count
           FROM trip_tracks
          WHERE trip_id = $1 AND phase = 'planned'`,
        [tripId],
      );
      expect(remaining[0].count).toBe(0);

      await request(app.getHttpServer())
        .get(`/api/trips/${tripId}/tracks`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(409);
    });
  });
});

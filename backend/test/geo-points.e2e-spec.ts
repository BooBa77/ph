import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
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
import { NakarteTrackService } from './../src/trips/nakarte-track';

/**
 * «Тропы»: точки и загадки (18.12.2026, e2e на живой БД).
 *
 * Проверяем: точку создают только KMZ/KML с одной точкой или ссылкой
 * nakarte с одной точкой (`nktp` или `nktl`-трек из одной точки); линия
 * без точек, линия-трек и сложная ссылка — отказ; дубль координат — 409;
 * имя серверное, фото одно; чат загадки уведомляет автора «разгадал»
 * ровно одной карточкой, не себе и молчит, пока автор смотрит чат;
 * «Загадка разгадана» удаляет объект, чат, фото и уведомления.
 */
describe('Тропы: точки и загадки (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let conversationEvents: ConversationEventsService;
  let authorId: string;
  let authorToken: string;
  let solverId: string;
  let solverToken: string;
  let solverName: string;
  const topographers: Array<{ id: string; token: string }> = [];
  const allUserIds: string[] = [];
  const typeIds: string[] = [];
  const createdIds: string[] = [];
  let pointCode: string;
  let pointCode2: string;
  let riddleCode: string;
  let pointTypeName: string;
  let pointTypeName2: string;
  let lastCode: string | null = null;
  /** Сеть в e2e не нужна: ответ tracks.nakarte.me подменяем разобранным треком. */
  let resolveNakarteGeometry: MockInstance<
    NakarteTrackService['resolveGeometry']
  >;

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

  async function makeJpeg(): Promise<Buffer> {
    return sharp({
      create: {
        width: 320,
        height: 240,
        channels: 3,
        background: '#227744',
      },
    })
      .jpeg()
      .toBuffer();
  }

  function pointKml(
    lng: number,
    lat: number,
    name = 'Точка',
    altitude?: number,
  ): Buffer {
    const coordinates =
      altitude === undefined ? `${lng},${lat}` : `${lng},${lat},${altitude}`;
    return Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>${name}</name>
    <Point><coordinates>${coordinates}</coordinates></Point>
  </Placemark>
</Document></kml>`,
    );
  }

  const LINE_ONLY_KML = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Линия</name>
    <LineString><coordinates>60.1,10.1 60.2,10.2</coordinates></LineString>
  </Placemark>
</Document></kml>`,
  );

  const MULTI_POINT_KML = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Первая</name><Point><coordinates>61.1,11.1</coordinates></Point></Placemark>
  <Placemark><name>Вторая</name><Point><coordinates>61.2,11.2</coordinates></Point></Placemark>
</Document></kml>`,
  );

  function createPoint(
    token: string,
    typeCode: string,
    file: { buffer: Buffer; filename: string },
    extra: {
      description?: string;
      link?: string;
      photo?: Buffer;
    } = {},
  ) {
    const builder = request(app.getHttpServer())
      .post('/api/geo/points')
      .set('Authorization', `Bearer ${token}`)
      .field('typeCode', typeCode)
      .field('description', extra.description ?? 'Описание точки e2e');
    if (extra.link !== undefined) builder.field('nakarteUrl', extra.link);
    else builder.attach('file', file.buffer, file.filename);
    if (extra.photo !== undefined) {
      builder.attach('photos', extra.photo, 'photo.jpg');
    }
    return builder;
  }

  async function createRiddle(lng: number, lat: number): Promise<string> {
    const created = await createPoint(
      authorToken,
      riddleCode,
      { buffer: pointKml(lng, lat, 'Загадка e2e'), filename: 'riddle.kml' },
    ).expect(201);
    const id = String(created.body.id);
    createdIds.push(id);
    return id;
  }

  beforeAll(async () => {
    resolveNakarteGeometry = vi
      .spyOn(NakarteTrackService.prototype, 'resolveGeometry')
      .mockResolvedValue(null);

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
    conversationEvents = moduleFixture.get(ConversationEventsService);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const author = await login(`geo-points-author-${Date.now()}@example.com`);
    authorId = author.id;
    authorToken = author.token;

    const solver = await login(`geo-points-solver-${Date.now()}@example.com`);
    solverId = solver.id;
    solverToken = solver.token;

    for (let i = 0; i < 4; i += 1) {
      const topographer = await login(
        `geo-points-topographer-${i}-${Date.now()}@example.com`,
      );
      topographers.push(topographer);
      await dataSource.query(
        `INSERT INTO user_group_members (group_code, user_id)
         VALUES ('topographers', $1) ON CONFLICT DO NOTHING`,
        [topographer.id],
      );
    }

    allUserIds.push(
      authorId,
      solverId,
      ...topographers.map((item) => item.id),
    );

    const authorRows = await dataSource.query(
      `SELECT display_name FROM users WHERE id = $1`,
      [authorId],
    );
    expect(authorRows).toHaveLength(1);
    const solverRows = await dataSource.query(
      `SELECT display_name FROM users WHERE id = $1`,
      [solverId],
    );
    solverName = String(solverRows[0]?.display_name ?? '');

    pointCode = `e2e-points-point-${Date.now()}`;
    pointTypeName = `Точка e2e ${Date.now()}`;
    const pointType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, $2, 'point', 'home', '#92400e', 996)
       RETURNING id`,
      [pointCode, pointTypeName],
    );
    typeIds.push(String(pointType[0].id));

    pointCode2 = `e2e-points-point2-${Date.now()}`;
    pointTypeName2 = `Стоянка e2e ${Date.now()}`;
    const pointType2 = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, $2, 'point', 'camp', '#166534', 994)
       RETURNING id`,
      [pointCode2, pointTypeName2],
    );
    typeIds.push(String(pointType2[0].id));

    // «Загадка» — штатный тип из миграции 140; свой не заводим, чтобы
    // проверять именно тот код, по которому сервер узнаёт загадку.
    riddleCode = 'riddle';
    const riddleType = await dataSource.query(
      `SELECT id FROM geo_types WHERE code = $1`,
      [riddleCode],
    );
    if (riddleType.length === 0) {
      const inserted = await dataSource.query(
        `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
         VALUES ($1, 'Загадка e2e', 'point', 'question', '#a21caf', 995)
         RETURNING id`,
        [riddleCode],
      );
      typeIds.push(String(inserted[0].id));
    }
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        `DELETE FROM notifications
          WHERE recipient_user_id = ANY($1::uuid[])
             OR subject_user_id = ANY($1::uuid[])`,
        [allUserIds],
      );
      await dataSource.query(
        `DELETE FROM project_history
          WHERE geo_object_id = ANY($1::bigint[])
             OR actor_user_id = ANY($2::uuid[])`,
        [createdIds, allUserIds],
      );
      await dataSource.query(
        `DELETE FROM geo_objects
          WHERE id = ANY($1::bigint[])
             OR type_id = ANY($2::bigint[])`,
        [createdIds, typeIds],
      );
      await dataSource.query(
        'DELETE FROM geo_types WHERE id = ANY($1::bigint[])',
        [typeIds],
      );
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
    }
    resolveNakarteGeometry?.mockRestore();
    await app?.close();
  });

  it('точка из KML: серверное имя, фото 400×400, проверка и дубль координат', async () => {
    const created = await createPoint(
      authorToken,
      pointCode,
      { buffer: pointKml(0.1234567, 0.7654321, 'Изба'), filename: 'point.kml' },
      { photo: await makeJpeg(), description: 'Изба из KML' },
    ).expect(201);
    const id = String(created.body.id);
    createdIds.push(id);

    expect(created.body.geometry).toEqual({
      type: 'Point',
      coordinates: [0.1234567, 0.7654321],
    });
    expect(created.body.properties.type.code).toBe(pointCode);
    expect(created.body.properties.name).toMatch(
      new RegExp(`^${pointTypeName} \\d{12}$`),
    );
    expect(created.body.properties.description).toBe('Изба из KML');
    expect(created.body.properties.lengthMeters).toBeNull();
    expect(created.body.properties.photos).toHaveLength(1);
    expect(created.body.properties.photos[0]).toMatch(
      /^\/api\/uploads\/photos\/[0-9a-f-]{36}\.webp$/,
    );
    expect(created.body.properties.review.assignees).toHaveLength(3);

    const duplicate = await createPoint(
      solverToken,
      pointCode,
      { buffer: pointKml(0.1234567, 0.7654321), filename: 'point.kml' },
    ).expect(409);
    expect(duplicate.body.message).toContain('координатами');
  });

  it('точка: высота из KML — [[z]], без высоты и из nakarte — SQL NULL', async () => {
    const profileOf = async (id: string): Promise<unknown> => {
      const rows = await dataSource.query(
        `SELECT elevation_profile FROM geo_objects WHERE id = $1`,
        [id],
      );
      return rows[0].elevation_profile;
    };

    const created = await createPoint(
      authorToken,
      pointCode,
      {
        buffer: pointKml(70.1, 20.1, 'Высокая', 1234),
        filename: 'height.kml',
      },
    ).expect(201);
    const id = String(created.body.id);
    createdIds.push(id);
    expect(created.body.elevationProfile).toBeUndefined();
    expect(created.body.properties.elevationProfile).toBeUndefined();
    expect(await profileOf(id)).toEqual([[1234]]);

    // Геометрия двумерная: в точке только lon и lat.
    const rows = await dataSource.query(
      `SELECT ST_AsGeoJSON(geom) AS geojson FROM geo_objects WHERE id = $1`,
      [id],
    );
    const geometry = JSON.parse(rows[0].geojson as string) as {
      coordinates: number[];
    };
    expect(geometry.coordinates).toHaveLength(2);

    // Правка до утверждения: новая точка без высоты обнуляет профиль.
    const flat = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .attach('file', pointKml(70.2, 20.2, 'Без высоты'), 'flat.kml')
      .expect(200);
    expect(flat.body.geometry).toEqual({
      type: 'Point',
      coordinates: [70.2, 20.2],
    });
    expect(await profileOf(id)).toBeNull();

    // Правка на nakarte: высот нет — профиль остаётся SQL NULL.
    const fromLink = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .field(
        'nakarteUrl',
        'https://nakarte.me/#m=14/20.3/70.3&nktp=20.3/70.3',
      )
      .expect(200);
    expect(fromLink.body.geometry).toEqual({
      type: 'Point',
      coordinates: [70.3, 20.3],
    });
    expect(await profileOf(id)).toBeNull();

    // Точка без третьей координаты в KML — SQL NULL, не [[null]].
    const noHeight = await createPoint(
      authorToken,
      pointCode,
      { buffer: pointKml(70.4, 20.4, 'Ровная'), filename: 'no-height.kml' },
    ).expect(201);
    createdIds.push(String(noHeight.body.id));
    expect(await profileOf(String(noHeight.body.id))).toBeNull();
  });

  it('точка из nakarte: nktp, nktl из одной точки; линия и сложная ссылка — отказ', async () => {
    const created = await createPoint(
      authorToken,
      pointCode,
      { buffer: Buffer.from(''), filename: 'unused.kml' },
      { link: 'https://nakarte.me/#m=14/51.5/103.6&nktp=51.75/103.85' },
    ).expect(201);
    createdIds.push(String(created.body.id));
    expect(created.body.geometry).toEqual({
      type: 'Point',
      coordinates: [103.85, 51.75],
    });

    // Ссылка пользователя 19.12.2026: на nakarte это одна точка, но в
    // адресе `nktl` — трек «New track» с одной путевой точкой «001».
    // Сеть подменена; координаты уникальные, чтобы не столкнуться с живой
    // точкой, которую владелец мог оставить на стенде по той же ссылке.
    const stamp = Date.now() % 10000;
    const pointLat = 60 + stamp / 10000;
    const pointLng = 10 + stamp / 10000;
    resolveNakarteGeometry.mockResolvedValueOnce([
      {
        trackName: 'New track',
        pointName: '001',
        segments: [],
        waypoints: [{ name: '001', lat: pointLat, lng: pointLng }],
      },
    ]);
    const fromTrack = await createPoint(
      authorToken,
      pointCode,
      { buffer: Buffer.from(''), filename: 'unused.kml' },
      {
        link: 'https://nakarte.me/#min=2/1/1/1&m=18/51.51121/104.06961&l=O&nktl=C-n3ZC4EMFtKrgRMCCns8w',
      },
    ).expect(201);
    createdIds.push(String(fromTrack.body.id));
    expect(fromTrack.body.geometry.type).toBe('Point');
    expect(fromTrack.body.geometry.coordinates[0]).toBeCloseTo(pointLng, 5);
    expect(fromTrack.body.geometry.coordinates[1]).toBeCloseTo(pointLat, 5);

    // Трек с линией по `nktl` — по-прежнему не точка.
    resolveNakarteGeometry.mockResolvedValueOnce([
      {
        trackName: 'Линия',
        pointName: null,
        segments: [
          [
            { lat: 51.5, lng: 103.6 },
            { lat: 51.6, lng: 103.7 },
          ],
        ],
        waypoints: [],
      },
    ]);
    const lineTrack = await createPoint(
      authorToken,
      pointCode,
      { buffer: Buffer.from(''), filename: 'unused.kml' },
      { link: 'https://nakarte.me/#m=14/51.5/103.6&nktl=line_KEY' },
    ).expect(400);
    expect(lineTrack.body.message).toBe(
      'Ошибка, это сложный объект, а не точка',
    );

    // Точку из nakarte получить не удалось — понятная ошибка, не «сложный объект».
    resolveNakarteGeometry.mockResolvedValueOnce(null);
    const unavailable = await createPoint(
      authorToken,
      pointCode,
      { buffer: Buffer.from(''), filename: 'unused.kml' },
      { link: 'https://nakarte.me/#m=14/51.5/103.6&nktl=abc' },
    ).expect(400);
    expect(unavailable.body.message).toContain(
      'Не удалось получить точку из nakarte',
    );

    const noPoint = await createPoint(
      authorToken,
      pointCode,
      { buffer: LINE_ONLY_KML, filename: 'line.kml' },
    ).expect(400);
    expect(noPoint.body.message).toContain('нет точки');

    const multiplePoints = await createPoint(
      authorToken,
      pointCode,
      { buffer: MULTI_POINT_KML, filename: 'points.kml' },
    ).expect(400);
    expect(multiplePoints.body.message).toContain('несколько точек');

    const complex = await createPoint(
      authorToken,
      pointCode,
      { buffer: Buffer.from(''), filename: 'unused.kml' },
      {
        link: 'https://nakarte.me/#m=14/51.5/103.6&nktp=51.5/103.6&nktp=51.6/103.7',
      },
    ).expect(400);
    expect(complex.body.message).toBe('Ошибка, это сложный объект, а не точка');
  });

  it('автор правит свою точку до утверждения, после утверждения — 409', async () => {
    const created = await createPoint(
      authorToken,
      pointCode,
      {
        buffer: pointKml(13.1, 63.1, 'Точка для правки'),
        filename: 'edit-point.kml',
      },
      { description: 'До правки' },
    ).expect(201);
    const id = String(created.body.id);
    createdIds.push(id);
    const oldName = created.body.properties.name as string;
    const assignees = created.body.properties.review.assignees as Array<{
      id: string;
    }>;
    const reviewer = topographers.find((item) =>
      assignees.some((assignee) => assignee.id === item.id),
    )!;
    expect(reviewer).toBeDefined();
    const cardsBefore = await dataSource.query(
      `SELECT body, announce FROM notifications
        WHERE kind = 'geo_track_review' AND geo_object_id = $1
          AND recipient_user_id = $2`,
      [id, reviewer.id],
    );
    expect(cardsBefore).toHaveLength(1);

    // Текст карточки проверки меняется вместе с автоименем, а получатель
    // получает кадр `notifications` для перечитывания панели (SSE).
    const events: Array<{ kind: string }> = [];
    const subscription = conversationEvents
      .stream(reviewer.id)
      .subscribe((event) => events.push(event));

    const edited = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .field('typeCode', pointCode2)
      .field('description', 'После правки')
      .field(
        'nakarteUrl',
        'https://nakarte.me/#m=14/63.25/13.25&nktp=63.25/13.25',
      )
      .expect(200);
    expect(edited.body.geometry).toEqual({
      type: 'Point',
      coordinates: [13.25, 63.25],
    });
    expect(edited.body.properties.description).toBe('После правки');
    expect(edited.body.properties.type.code).toBe(pointCode2);
    const newName = edited.body.properties.name as string;
    expect(newName).toMatch(new RegExp(`^${pointTypeName2} \\d{12}$`));
    expect(newName).not.toBe(oldName);

    const cardsAfter = await dataSource.query(
      `SELECT body, announce FROM notifications
        WHERE kind = 'geo_track_review' AND geo_object_id = $1
          AND recipient_user_id = $2`,
      [id, reviewer.id],
    );
    expect(cardsAfter).toHaveLength(1);
    expect(cardsAfter[0].body).toContain(`«${newName}»`);
    expect(cardsAfter[0].body).not.toContain(`«${oldName}»`);
    expect(cardsAfter[0].announce).toContain(`«${newName}»`);
    expect(events.some((event) => event.kind === 'notifications')).toBe(true);
    subscription.unsubscribe();

    // Не топограф чужую точку на проверке не правит.
    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${solverToken}`)
      .field('description', 'Чужая правка')
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);

    // После утверждения автор точку больше не правит.
    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .field('description', 'После утверждения нельзя')
      .expect(409);
  });

  it('загадка: чат уведомляет автора «разгадал», не себе и один раз', async () => {
    const id = await createRiddle(62.1, 12.1);

    // Своё сообщение автору карточку не создаёт.
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Подсказка в описании' })
      .expect(201);
    let cards = await dataSource.query(
      `SELECT id FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(0);

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Разгадал!' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Второе сообщение' })
      .expect(201);

    cards = await dataSource.query(
      `SELECT recipient_user_id, body, geo_object_id::text AS geo_object_id
         FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].recipient_user_id).toBe(authorId);
    expect(cards[0].body).toBe(`${solverName} разгадал твою загадку`);
    expect(cards[0].geo_object_id).toBe(id);

    const list = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    const card = (list.body.geo as Array<{ kind: string; geoObjectId: string | null }>).find(
      (item) => item.kind === 'geo_riddle_solved' && item.geoObjectId === id,
    );
    expect(card).toBeDefined();
  });

  it('загадка: пока автор смотрит чат, карточка снимается и не создаётся', async () => {
    const id = await createRiddle(62.2, 12.2);

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Первый разгадал' })
      .expect(201);
    let cards = await dataSource.query(
      `SELECT id FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(1);

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/presence`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    cards = await dataSource.query(
      `SELECT id FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(0);

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Второй разгадал' })
      .expect(201);
    cards = await dataSource.query(
      `SELECT id FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(0);

    // Ушёл со страницы — следующее сообщение снова даёт карточку.
    await request(app.getHttpServer())
      .delete(`/api/geo/objects/${id}/presence`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(204);
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Третий разгадал' })
      .expect(201);
    cards = await dataSource.query(
      `SELECT id FROM notifications
        WHERE kind = 'geo_riddle_solved' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(1);
  });

  it('«Загадка разгадана»: автор удаляет всё без согласования, чужой — 403', async () => {
    const photo = await makeJpeg();
    const created = await createPoint(
      authorToken,
      riddleCode,
      { buffer: pointKml(62.3, 12.3, 'Закрываемая'), filename: 'riddle.kml' },
      { photo },
    ).expect(201);
    const id = String(created.body.id);
    createdIds.push(id);
    const photoUrl = created.body.properties.photos[0] as string;

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${solverToken}`)
      .send({ body: 'Разгадано' })
      .expect(201);

    const denied = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/riddle-solved`)
      .set('Authorization', `Bearer ${solverToken}`)
      .expect(403);
    expect(denied.body.message).toContain('автор');

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/riddle-solved`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(404);
    const messages = await dataSource.query(
      `SELECT 1 FROM geo_object_messages WHERE geo_object_id = $1`,
      [id],
    );
    expect(messages).toHaveLength(0);
    const cards = await dataSource.query(
      `SELECT 1 FROM notifications WHERE geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(0);
    const photos = await dataSource.query(
      `SELECT 1 FROM photos WHERE url = $1`,
      [photoUrl],
    );
    expect(photos).toHaveLength(0);
  });
});

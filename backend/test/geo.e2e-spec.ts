import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';

/**
 * Гео-слой «Треков и маршрутов» (e2e, 15.12.2026).
 *
 * Проверяем на живой БД и живом приложении то, чего не видит юнит:
 * выборку по bbox (точка внутри/снаружи, линия пересекает окно), фильтр
 * по типам, GeoJSON и GPX. GPX — главное: валидная XML-структура, число
 * `<wpt>`/`<trk>` и отсутствие склейки линий.
 *
 * Тест сам заводит типы, объекты и фото и убирает их за собой. Он не
 * зависит от dev-сида `seed:geo-demo`: сид — это данные стенда, а тест
 * должен проходить и на пустой БД.
 */
describe('Гео-объекты (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let accessToken: string;
  let userId: string;
  let pointTypeId: string;
  let lineTypeId: string;
  let bulkTypeId: string;
  let pointInsideId: string;
  let pointEscapedId: string;
  let lineCrossId: string;
  let lineFarId: string;
  let lastCode: string | null = null;

  const email = `geo-e2e-${Date.now()}@example.com`;
  const pointCode = `e2e-geo-point-${Date.now()}`;
  const lineCode = `e2e-geo-line-${Date.now()}`;
  const bulkCode = `e2e-geo-bulk-${Date.now()}`;

  /** Bbox основного набора: включает точку внутри, линию пересечения и т.д. */
  const MAIN_BBOX = '104,51,111,56';
  /** Bbox, который пересекает только одна линия (концы снаружи). */
  const CROSS_BBOX = '104.9,51.9,105.1,52.1';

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

  /** Простейшая проверка сбалансированности XML для нашего GPX. */
  function expectWellFormedXml(xml: string): void {
    const body = xml.replace(/<\?xml[^?]*\?>/, '');
    const tags = [...body.matchAll(/<\/?([A-Za-z_][\w:.-]*)(?:\s[^>]*)?\/?>/g)];
    expect(tags.length).toBeGreaterThan(0);

    const stack: string[] = [];
    let previousEnd = 0;
    for (const tag of tags) {
      const raw = tag[0];
      // Между тегами не должно быть «голых» угловых скобок (неэкранированных).
      expect(body.slice(previousEnd, tag.index)).not.toContain('<');
      previousEnd = (tag.index ?? 0) + raw.length;

      const name = tag[1]!;
      if (raw.startsWith('</')) {
        expect(stack.pop()).toBe(name);
      } else if (!raw.endsWith('/>')) {
        stack.push(name);
      }
    }
    expect(stack).toEqual([]);
    expect(body.slice(previousEnd)).not.toContain('<');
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
    accessToken = author.token;
    userId = author.id;

    const pointType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тестовая точка', 'point', 'pin', '#111111', 1)
       RETURNING id`,
      [pointCode],
    );
    pointTypeId = pointType[0].id;

    const lineType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тестовая линия', 'line', 'route', '#222222', 2)
       RETURNING id`,
      [lineCode],
    );
    lineTypeId = lineType[0].id;

    const bulkType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тестовый объём', 'point', 'pin', '#333333', 3)
       RETURNING id`,
      [bulkCode],
    );
    bulkTypeId = bulkType[0].id;

    const insertObject = async (
      typeId: string,
      name: string,
      wkt: string,
      description: string | null,
    ): Promise<string> => {
      const rows = await dataSource.query(
        `INSERT INTO geo_objects
           (type_id, name, geom, description, author_user_id)
         VALUES ($1, $2, ST_GeomFromText($3, 4326), $4, $5)
         RETURNING id`,
        [typeId, name, wkt, description, userId],
      );
      return rows[0].id;
    };

    pointInsideId = await insertObject(
      pointTypeId,
      'Тестовая изба',
      'POINT(105 52)',
      'Описание тестовой избы',
    );
    pointEscapedId = await insertObject(
      pointTypeId,
      'Родник <Серебряный> & Ко',
      'POINT(106 52)',
      '1 < 2 & "кавычки"',
    );
    await insertObject(
      pointTypeId,
      'Точка вне окна',
      'POINT(110.5 55.5)',
      'Она не должна попасть в малое окно',
    );
    lineCrossId = await insertObject(
      lineTypeId,
      'Линия через окно',
      'LINESTRING(104.8 51.8, 105.2 52.2)',
      'Концы снаружи, середина внутри',
    );
    lineFarId = await insertObject(
      lineTypeId,
      'Дальняя линия',
      'LINESTRING(109 54, 109.5 54.5)',
      null,
    );

    const photo1 = randomUUID();
    const photo2 = randomUUID();
    await dataSource.query(
      `INSERT INTO photos (id, url)
       VALUES ($1, '/api/uploads/photos/geo/e2e-1.webp'),
              ($2, '/api/uploads/photos/geo/e2e-2.webp')`,
      [photo1, photo2],
    );
    await dataSource.query(
      `INSERT INTO geo_object_photos (object_id, photo_id, sort_order)
       VALUES ($1, $2, 0), ($1, $3, 1)`,
      [pointInsideId, photo1, photo2],
    );

    // 501 точка для проверки предупреждения о слишком большом экспорте.
    await dataSource.query(
      `INSERT INTO geo_objects
         (type_id, name, geom, description, author_user_id)
       SELECT $1, 'Пакетная точка ' || g,
              ST_GeomFromText('POINT(' || (114 + g * 0.001) || ' ' || (59 + g * 0.001) || ')', 4326),
              'Пакет', $2
         FROM generate_series(1, 501) AS g`,
      [bulkTypeId, userId],
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        'DELETE FROM geo_objects WHERE type_id = ANY($1::bigint[])',
        [[pointTypeId, lineTypeId, bulkTypeId]],
      );
      await dataSource.query(
        'DELETE FROM geo_types WHERE id = ANY($1::bigint[])',
        [[pointTypeId, lineTypeId, bulkTypeId]],
      );
      if (userId) {
        await dataSource.query('DELETE FROM users WHERE id = $1', [userId]);
      }
    }
    await app?.close();
  });

  it('без токена отвечает 401', async () => {
    await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${MAIN_BBOX}`)
      .expect(401);
  });

  it('справочник типов отдаёт наши типы в порядке sort_order', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/geo/types')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    const codes = (response.body.types as { code: string }[]).map(
      (type) => type.code,
    );
    expect(codes).toContain(pointCode);
    expect(codes).toContain(lineCode);
    expect(codes.indexOf(pointCode)).toBeLessThan(codes.indexOf(lineCode));

    const point = response.body.types.find(
      (type: { code: string }) => type.code === pointCode,
    );
    expect(point).toMatchObject({
      name: 'Тестовая точка',
      geometryKind: 'point',
      icon: 'pin',
      color: '#111111',
    });
  });

  it('bbox: точка внутри есть, точка снаружи нет; линия пересекает окно', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${CROSS_BBOX}&types=${pointCode},${lineCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(response.body.type).toBe('FeatureCollection');

    const ids = (response.body.features as { id: string }[]).map((f) => f.id);
    expect(ids).toContain(pointInsideId);
    expect(ids).not.toContain(pointEscapedId);
    expect(ids).toContain(lineCrossId);
    expect(ids).not.toContain(lineFarId);

    const point = response.body.features.find(
      (feature: { id: string }) => feature.id === pointInsideId,
    );
    expect(point.geometry).toEqual({
      type: 'Point',
      coordinates: [105, 52],
    });
    expect(point.properties).toMatchObject({
      name: 'Тестовая изба',
      description: 'Описание тестовой избы',
      author: { id: userId, displayName: expect.any(String) },
      type: {
        code: pointCode,
        name: 'Тестовая точка',
        geometryKind: 'point',
      },
      photos: [
        '/api/uploads/photos/geo/e2e-1.webp',
        '/api/uploads/photos/geo/e2e-2.webp',
      ],
    });
    expect(typeof point.properties.createdAt).toBe('string');

    const line = response.body.features.find(
      (feature: { id: string }) => feature.id === lineCrossId,
    );
    expect(line.geometry.type).toBe('LineString');
    expect(line.geometry.coordinates).toHaveLength(2);
  });

  it('фильтр по типу: только точки или только линии', async () => {
    const onlyPoints = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${MAIN_BBOX}&types=${pointCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const pointKinds = (
      onlyPoints.body.features as {
        properties: { type: { geometryKind: string } };
      }[]
    ).map((feature) => feature.properties.type.geometryKind);
    expect(pointKinds.length).toBeGreaterThan(0);
    expect(pointKinds.every((kind) => kind === 'point')).toBe(true);

    const onlyLines = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${MAIN_BBOX}&types=${lineCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const lineKinds = (
      onlyLines.body.features as {
        properties: { type: { geometryKind: string } };
      }[]
    ).map((feature) => feature.properties.type.geometryKind);
    expect(lineKinds.length).toBeGreaterThan(0);
    expect(lineKinds.every((kind) => kind === 'line')).toBe(true);
  });

  it('без bbox или с битым bbox — 400', async () => {
    await request(app.getHttpServer())
      .get('/api/geo/objects')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/geo/objects?bbox=110,55,104,56')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
  });

  it('GPX: валидный XML, отдельные wpt и trk, линии не склеены', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=${MAIN_BBOX}&types=${pointCode},${lineCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(response.headers['content-type']).toContain('application/gpx+xml');
    expect(response.headers['content-disposition']).toContain('.gpx');

    const xml = response.text;
    expectWellFormedXml(xml);

    // В основном окне три точки (внутри, экранированная, вне малого окна),
    // две линии; тяжёлый пакет живёт в другом окне и сюда не попадает.
    expect((xml.match(/<wpt\b/g) ?? []).length).toBe(3);
    expect((xml.match(/<trk>/g) ?? []).length).toBe(2);
    expect((xml.match(/<trkseg>/g) ?? []).length).toBe(2);

    const tracks = xml.split('<trk>');
    expect(tracks).toHaveLength(3);
    expect(tracks[1]).toContain('<name>Линия через окно</name>');
    expect(tracks[1]).not.toContain('Дальняя линия');
    expect(tracks[1]).toContain('lat="51.8000000" lon="104.8000000"');
    expect(tracks[2]).toContain('<name>Дальняя линия</name>');
    expect(tracks[2]).not.toContain('Линия через окно');

    expect(xml).toContain('<name>Тестовая изба</name>');
    expect(xml).toContain('<type>Тестовая точка</type>');
    expect(xml).toContain('<desc>Описание тестовой избы</desc>');
    expect(xml).toContain('<name>Родник &lt;Серебряный&gt; &amp; Ко</name>');
    expect(xml).toContain('<desc>1 &lt; 2 &amp; &quot;кавычки&quot;</desc>');
  });

  it('GPX с фильтром по типу: только выбранный вид', async () => {
    const points = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=${MAIN_BBOX}&types=${pointCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((points.text.match(/<wpt\b/g) ?? []).length).toBe(3);
    expect((points.text.match(/<trk>/g) ?? []).length).toBe(0);

    const lines = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=${MAIN_BBOX}&types=${lineCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((lines.text.match(/<wpt\b/g) ?? []).length).toBe(0);
    expect((lines.text.match(/<trk>/g) ?? []).length).toBe(2);
  });

  it('слишком большой экспорт — 413 с предупреждением', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=114,59,116,61&types=${bulkCode}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(413);

    expect(String(response.body.message)).toContain('501');
    expect(String(response.body.message)).toContain('предела');
  });

  it('сезон Лыжни: эта зима и прошлая по created_at, другие типы не режутся', async () => {
    const skiType = await dataSource.query(
      `SELECT id FROM geo_types WHERE code = 'ski_track'`,
    );
    expect(skiType).toHaveLength(1);
    const skiTypeId = String(skiType[0].id);

    const inserted = await dataSource.query(
      `INSERT INTO geo_objects
         (type_id, name, geom, author_user_id, created_at, updated_at)
       VALUES
         ($1, 'Лыжня этой зимы', ST_GeomFromText('POINT(120.5 60.5)', 4326),
          $2, '2026-12-17T05:00:00Z', '2026-12-17T05:00:00Z'),
         ($1, 'Лыжня прошлой зимы', ST_GeomFromText('POINT(120.5 60.5)', 4326),
          $2, '2025-12-17T05:00:00Z', '2025-12-17T05:00:00Z')
       RETURNING id`,
      [skiTypeId, userId],
    );
    const [currentId, previousId] = inserted.map((row: { id: string }) =>
      String(row.id),
    );

    try {
      const current = await request(app.getHttpServer())
        .get(
          `/api/geo/objects?bbox=120,60,121,61&types=ski_track&skiSeason=current`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(current.body.features.map((f: { id: string }) => f.id)).toEqual([
        currentId,
      ]);

      const previous = await request(app.getHttpServer())
        .get(
          `/api/geo/objects?bbox=120,60,121,61&types=ski_track&skiSeason=previous`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(previous.body.features.map((f: { id: string }) => f.id)).toEqual([
        previousId,
      ]);

      const all = await request(app.getHttpServer())
        .get(`/api/geo/objects?bbox=120,60,121,61&types=ski_track&skiSeason=all`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(all.body.features.map((f: { id: string }) => f.id).sort()).toEqual(
        [currentId, previousId].sort(),
      );
    } finally {
      await dataSource.query(
        'DELETE FROM geo_objects WHERE id = ANY($1::bigint[])',
        [[currentId, previousId]],
      );
    }
  });
});

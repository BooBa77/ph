import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { UPLOADS_DIR } from './../src/config/uploads.config';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { buildZip, readZipEntries } from './../src/trips/track-file';
import { TopologyService } from './../src/topology/topology.service';

/**
 * «Тропы»: доработки 16.12.2026 (e2e на живой БД).
 *
 * Проверяем: фильтр ANY и по авторам, длину линии в API, чтение KML/KMZ
 * (выбор одного фото из KMZ), «обратить внимание» для pending/approved,
 * правку утверждённого трека топографом только семантики с системным
 * сообщением и историей, пометку удаления без снятия публикации, KML-экспорт
 * с фото и без, послойные имена и отсутствие файлов пустых типов.
 */
describe('Тропы: KMZ, фильтр, внимание, правка и удаление (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let researcherId: string;
  let researcherToken: string;
  let outsiderId: string;
  let outsiderToken: string;
  const topographers: Array<{ id: string; token: string }> = [];
  const allUserIds: string[] = [];
  const createdTrackIds: string[] = [];
  let lineCode: string;
  let lineCode2: string;
  let pointCode: string;
  let lineTypeId: string;
  let lineTypeId2: string;
  let pointTypeId: string;
  let pointId: string;
  let pointPhotoDir: string;
  let lastCode: string | null = null;

  const BBOX = '60,10,61,11';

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

  const LINE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Линия</name><LineString><coordinates>60.1,10.1 60.2,10.2</coordinates></LineString></Placemark>
</Document></kml>`;

  let lineCounter = 0;

  /**
   * Тесты создают много треков одним автором; с 25.12.2026 отказ только при
   * 100% совпадении всех уникальных точек своей линии. Поэтому однотипным
   * вызовам всё равно даём сдвиг координат, чтобы не проверять дубль там,
   * где сценарий не про него.
   */
  function uniqueLineKml(): string {
    lineCounter += 1;
    const dx = lineCounter * 0.001;
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Линия</name><LineString><coordinates>${(60.1 + dx).toFixed(4)},10.1 ${(60.2 + dx).toFixed(4)},10.2</coordinates></LineString></Placemark>
</Document></kml>`;
  }

  async function makeJpeg(color: string): Promise<Buffer> {
    return sharp({
      create: {
        width: 320,
        height: 240,
        channels: 3,
        background: color,
      },
    })
      .jpeg()
      .toBuffer();
  }

  function createTrack(
    token: string,
    name: string,
    file: { buffer: Buffer; filename: string },
    extra: { description?: string; kmzPhoto?: string; typeCode?: string } = {},
  ) {
    const buffer =
      file.filename === 'line.kml' && file.buffer.equals(Buffer.from(LINE_KML))
        ? Buffer.from(uniqueLineKml())
        : file.buffer;
    const builder = request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${token}`)
      .field('name', name)
      .field('typeCode', extra.typeCode ?? lineCode)
      .field('description', extra.description ?? 'Описание e2e')
      .attach('file', buffer, file.filename);
    if (extra.kmzPhoto !== undefined) {
      builder.field('kmzPhoto', extra.kmzPhoto);
    }
    return builder;
  }

  /** Создать pending-трек, среди назначенных которого есть наш топограф. */
  async function createWithOurApprover(name: string): Promise<{
    created: request.Response;
    id: string;
    approver: { id: string; token: string };
    assignees: Array<{ id: string }>;
  }> {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const created = await createTrack(researcherToken, name, {
        buffer: Buffer.from(LINE_KML),
        filename: 'line.kml',
      }).expect(201);
      const id = String(created.body.id);
      createdTrackIds.push(id);
      const assignees = created.body.properties.review.assignees as Array<{
        id: string;
      }>;
      const approver = topographers.find((item) =>
        assignees.some((assignee) => assignee.id === item.id),
      );
      if (approver) return { created, id, approver, assignees };
    }
    throw new Error('не нашлось нашего топографа среди назначенных');
  }

  function parseBinary(
    res: NodeJS.ReadableStream,
    callback: (error: Error | null, body: Buffer) => void,
  ): void {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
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

    const researcher = await login(`geo-tropy-researcher-${Date.now()}@example.com`);
    researcherId = researcher.id;
    researcherToken = researcher.token;

    for (let i = 0; i < 4; i += 1) {
      const topographer = await login(
        `geo-tropy-topographer-${i}-${Date.now()}@example.com`,
      );
      topographers.push(topographer);
      await dataSource.query(
        `INSERT INTO user_group_members (group_code, user_id)
         VALUES ('topographers', $1) ON CONFLICT DO NOTHING`,
        [topographer.id],
      );
    }

    const outsider = await login(`geo-tropy-outsider-${Date.now()}@example.com`);
    outsiderId = outsider.id;
    outsiderToken = outsider.token;

    allUserIds.push(
      researcherId,
      outsiderId,
      ...topographers.map((item) => item.id),
    );

    lineCode = `e2e-tropy-line-${Date.now()}`;
    const lineType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тропа e2e', 'line', 'route', '#b45309', 998)
       RETURNING id`,
      [lineCode],
    );
    lineTypeId = String(lineType[0].id);

    lineCode2 = `e2e-tropy-line2-${Date.now()}`;
    const lineType2 = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тропка e2e', 'line', 'route', '#b45309', 997)
       RETURNING id`,
      [lineCode2],
    );
    lineTypeId2 = String(lineType2[0].id);

    pointCode = `e2e-tropy-point-${Date.now()}`;
    const pointType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Изба e2e', 'point', 'home', '#92400e', 999)
       RETURNING id`,
      [pointCode],
    );
    pointTypeId = String(pointType[0].id);

    const point = await dataSource.query(
      `INSERT INTO geo_objects
         (type_id, name, geom, description, author_user_id)
       VALUES ($1, 'Изба для экспорта', ST_GeomFromText('POINT(60.5 10.5)', 4326),
               'Точка с фото', $2)
       RETURNING id`,
      [pointTypeId, researcherId],
    );
    pointId = String(point[0].id);

    // Реальное фото на диске: KML-экспорт с фото читает файл через StorageService.
    pointPhotoDir = join(UPLOADS_DIR, 'photos', 'geo', pointId);
    await mkdir(pointPhotoDir, { recursive: true });
    const photoName = `${randomUUID()}.webp`;
    const photoUrl = `/api/uploads/photos/geo/${pointId}/${photoName}`;
    await writeFile(join(pointPhotoDir, photoName), Buffer.from('fake-webp-photo'));
    await dataSource.query(
      `INSERT INTO photos (id, url) VALUES ($1, $2)`,
      [randomUUID(), photoUrl],
    );
    await dataSource.query(
      `UPDATE geo_objects
          SET photo_id = (SELECT id FROM photos WHERE url = $2)
        WHERE id = $1`,
      [pointId, photoUrl],
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      const trackIds = [pointId, ...createdTrackIds].filter(Boolean);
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
        [trackIds, allUserIds],
      );
      await dataSource.query(
        `DELETE FROM geo_objects
          WHERE type_id = ANY($1::bigint[]) OR id = ANY($2::bigint[])`,
        [[lineTypeId, lineTypeId2, pointTypeId], trackIds],
      );
      // Принятые треки удалены прямым SQL — пересобираем граф, чтобы
      // рёбра не держали тестовые типы и не искажали данные стенда.
      await new TopologyService(dataSource).rebuild();
      await dataSource.query(
        'DELETE FROM geo_types WHERE id = ANY($1::bigint[])',
        [[lineTypeId, lineTypeId2, pointTypeId]],
      );
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
      await rm(pointPhotoDir, { recursive: true, force: true });
    }
    await app?.close();
  });

  it('фильтр типов: без параметра — все, пустой набор — ничего; авторский фильтр работает', async () => {
    const created = await createTrack(researcherToken, 'Линия для фильтра', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    createdTrackIds.push(String(created.body.id));

    const all = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${BBOX}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    const ids = (all.body.features as Array<{ id: string }>).map((f) => f.id);
    expect(ids).toContain(pointId);
    expect(ids).toContain(String(created.body.id));

    const emptyTypes = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${BBOX}&types=&authors=`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(emptyTypes.body.features).toEqual([]);

    const mine = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${BBOX}&authors=${researcherId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect((mine.body.features as Array<{ id: string }>).map((f) => f.id)).toContain(
      pointId,
    );

    const alien = await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${BBOX}&authors=${outsiderId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(alien.body.features).toEqual([]);

    await request(app.getHttpServer())
      .get(`/api/geo/objects?bbox=${BBOX}&authors=bad-id`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(400);
  });

  it('длина линии считается на сервере: у линии метры, у точки null', async () => {
    const created = await createTrack(researcherToken, 'Линия с длиной', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    createdTrackIds.push(String(created.body.id));

    expect(created.body.properties.lengthMeters).toBeGreaterThan(1000);
    expect(typeof created.body.properties.lengthMeters).toBe('number');

    const point = await request(app.getHttpServer())
      .get(`/api/geo/objects/${pointId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(point.body.properties.lengthMeters).toBeNull();
  });

  it('KML и KMZ читаются в Тропах; из KMZ выбирается ровно одно фото', async () => {
    const kmlTrack = await createTrack(researcherToken, 'KML-трек', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    createdTrackIds.push(String(kmlTrack.body.id));
    expect(kmlTrack.body.geometry.type).toBe('LineString');

    const kmlWithPhotos = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Точка A</name>
        <description><![CDATA[<img src="files/a.jpg" />]]></description>
        <ExtendedData xmlns:lc="http://www.locusmap.eu"><lc:attachment>files/a.jpg</lc:attachment></ExtendedData>
        <Point><coordinates>60.3,10.3</coordinates></Point></Placemark>
      <Placemark><name>Точка B</name>
        <description><![CDATA[<img src="files/b.jpg" />]]></description>
        <ExtendedData xmlns:lc="http://www.locusmap.eu"><lc:attachment>files/b.jpg</lc:attachment></ExtendedData>
        <Point><coordinates>60.31,10.31</coordinates></Point></Placemark>
      <Placemark><name>Линия</name><LineString><coordinates>60.3,10.3 60.4,10.4</coordinates></LineString></Placemark>
    </Document></kml>`;
    const kmz = buildZip([
      { name: 'doc.kml', data: Buffer.from(kmlWithPhotos, 'utf8') },
      { name: 'files/a.jpg', data: await makeJpeg('#aa3300') },
      { name: 'files/b.jpg', data: await makeJpeg('#0033aa') },
    ]);

    const inspect = await request(app.getHttpServer())
      .post('/api/geo/kmz-inspect')
      .set('Authorization', `Bearer ${researcherToken}`)
      .attach('file', kmz, 'test3.kmz')
      .expect(201);
    expect(inspect.body.hasLine).toBe(true);
    expect(
      (inspect.body.photos as Array<{ name: string; preview: string }>).map(
        (photo) => photo.name,
      ),
    ).toEqual(['a.jpg', 'b.jpg']);
    expect(inspect.body.photos[0].preview).toMatch(/^data:image\/webp;base64,/);

    const selected = await createTrack(
      researcherToken,
      'KMZ с выбранным фото',
      { buffer: kmz, filename: 'test3.kmz' },
      { kmzPhoto: 'b.jpg' },
    ).expect(201);
    createdTrackIds.push(String(selected.body.id));
    expect(selected.body.properties.photos).toHaveLength(1);
    expect(selected.body.properties.photos[0]).toMatch(
      /^\/api\/uploads\/photos\/[0-9a-f-]{36}\.webp$/,
    );
    expect(selected.body.geometry.type).toBe('LineString');

    // Без выбора при двух фото ничего не прикрепляется. Другой автор,
    // чтобы не попасть под защиту от дублей линии того же автора.
    const noChoice = await createTrack(
      outsiderToken,
      'KMZ без выбора',
      { buffer: kmz, filename: 'test3.kmz' },
    ).expect(201);
    createdTrackIds.push(String(noChoice.body.id));
    expect(noChoice.body.properties.photos).toEqual([]);

    // С одним фото оно подставляется, даже если поле не передали.
    const singleKml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Фото</name>
        <description><![CDATA[<img src="files/only.jpg" />]]></description>
        <ExtendedData xmlns:lc="http://www.locusmap.eu"><lc:attachment>files/only.jpg</lc:attachment></ExtendedData>
        <Point><coordinates>60.5,10.5</coordinates></Point></Placemark>
      <Placemark><name>Линия</name><LineString><coordinates>60.5,10.5 60.6,10.6</coordinates></LineString></Placemark>
    </Document></kml>`;
    const singleKmz = buildZip([
      { name: 'doc.kml', data: Buffer.from(singleKml, 'utf8') },
      { name: 'files/only.jpg', data: await makeJpeg('#336699') },
    ]);
    const single = await createTrack(researcherToken, 'KMZ с одним фото', {
      buffer: singleKmz,
      filename: 'one.kmz',
    }).expect(201);
    createdTrackIds.push(String(single.body.id));
    expect(single.body.properties.photos).toHaveLength(1);
  });

  it('«Обратить внимание»: pending — назначенным топографам, без дублей', async () => {
    const created = await createTrack(researcherToken, 'Трек для внимания', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    const id = String(created.body.id);
    createdTrackIds.push(id);

    const assignees = created.body.properties.review.assignees as Array<{
      id: string;
    }>;
    expect(assignees).toHaveLength(3);

    const first = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/attention`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    expect(first.body.recipients).toBe(3);

    const second = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/attention`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    expect(second.body.recipients).toBe(3);

    const cards = await dataSource.query(
      `SELECT recipient_user_id, body FROM notifications
        WHERE kind = 'geo_track_attention' AND geo_object_id = $1`,
      [id],
    );
    expect(cards).toHaveLength(3);
    for (const card of cards as Array<{ recipient_user_id: string; body: string }>) {
      expect(card.body).toContain('просит обратить внимание');
      expect(assignees.some((a) => a.id === card.recipient_user_id)).toBe(true);
    }

    const history = await dataSource.query(
      `SELECT event FROM project_history WHERE geo_object_id = $1`,
      [id],
    );
    expect(history.map((row: { event: string }) => row.event)).toContain(
      'geo_track_attention',
    );

    const topographer = topographers.find((item) =>
      assignees.some((a) => a.id === item.id),
    )!;
    const list = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${topographer.token}`)
      .expect(200);
    const card = (list.body.geo as Array<{
      id: string;
      kind: string;
      geoObjectId: string | null;
      subjectUserId: string | null;
    }>).find(
      (item) => item.kind === 'geo_track_attention' && item.geoObjectId === id,
    );
    expect(card?.subjectUserId).toBe(outsiderId);

    // «ОК» такую карточку не закрывает: её снимает открытие объекта
    // топографом, иначе замечание пропало бы непрочитанным.
    await request(app.getHttpServer())
      .post(`/api/notifications/${card!.id}/close`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .expect(400);
  });

  it('«Обратить внимание»: утверждённый — новый круг, не автор/утвердивший', async () => {
    const { id, approver } = await createWithOurApprover(
      'Утверждённый для внимания',
    );
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);

    const response = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/attention`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    expect(response.body.recipients).toBe(3);

    const cards = await dataSource.query(
      `SELECT recipient_user_id FROM notifications
        WHERE kind = 'geo_track_attention' AND geo_object_id = $1`,
      [id],
    );
    const recipients = (cards as Array<{ recipient_user_id: string }>).map(
      (card) => card.recipient_user_id,
    );
    expect(recipients).toHaveLength(3);
    expect(recipients).not.toContain(approver.id);
    expect(recipients).not.toContain(researcherId);
    expect(recipients).not.toContain(outsiderId);
    const group = await dataSource.query(
      `SELECT user_id FROM user_group_members WHERE group_code = 'topographers'`,
    );
    const groupIds = (group as Array<{ user_id: string }>).map(
      (row) => row.user_id,
    );
    for (const recipient of recipients) {
      expect(groupIds).toContain(recipient);
    }
  });

  it('топограф правит утверждённый трек только семантикой: сообщение и история', async () => {
    const { id, approver } = await createWithOurApprover('Трек для правки');
    const editor = topographers.find((item) => item.id !== approver.id)!;
    // Женский род: системные строки пишут «изменила», а не «изменил».
    await dataSource.query(`UPDATE users SET gender = 'f' WHERE id = $1`, [
      editor.id,
    ]);
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);

    const before = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);

    // Автор после утверждения не правит.
    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('description', 'Автор не может')
      .expect(409);

    // Геометрия утверждённого не принимается.
    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${editor.token}`)
      .field('description', 'С файлом нельзя')
      .attach('file', Buffer.from(LINE_KML), 'line.kml')
      .expect(400);

    const stamp = String(before.body.properties.name).slice(-12);
    expect(before.body.properties.name).toMatch(/^Тропа e2e \d{12}$/);

    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${editor.token}`)
      .field('typeCode', lineCode2)
      .field('description', 'завалена камнями после майского селя')
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(after.body.properties.name).toBe(`Тропка e2e ${stamp}`);
    expect(after.body.properties.description).toBe(
      'завалена камнями после майского селя',
    );
    expect(after.body.geometry).toEqual(before.body.geometry);

    const messages = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    const system = (messages.body.messages as Array<{
      body: string;
      kind: string;
      author: { id: string };
    }>).filter((message) => message.kind === 'system');
    expect(system.map((message) => message.body)).toEqual(
      expect.arrayContaining([
        "изменила описание на 'завалена камнями после майского селя'",
        "изменила тип на 'Тропка e2e'",
      ]),
    );
    expect(system.every((message) => message.author.id === editor.id)).toBe(true);

    const history = await dataSource.query(
      `SELECT event, details FROM project_history
        WHERE geo_object_id = $1 AND event = 'geo_track_updated'`,
      [id],
    );
    expect(history.length).toBeGreaterThan(0);
    expect(history[0].details).toMatchObject({
      editedBy: 'topographer',
      geometryChanged: false,
    });
    expect(history[0].details.changedFields).toEqual(
      expect.arrayContaining(['name', 'type', 'description']),
    );
  });

  it('пометка удаления оставляет трек опубликованным до подтверждения', async () => {
    const { id, approver } = await createWithOurApprover('Трек на удаление');
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);

    // Даже сам утвердивший создаёт pending-запрос, а не удаляет сразу.
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);

    const requests = await dataSource.query(
      `SELECT status FROM geo_delete_requests WHERE geo_object_id = $1`,
      [id],
    );
    expect(requests).toEqual([{ status: 'pending' }]);

    const assignments = await dataSource.query(
      `SELECT a.user_id
         FROM geo_delete_request_assignments a
         JOIN geo_delete_requests r ON r.id = a.request_id
        WHERE r.geo_object_id = $1 AND r.status = 'pending'
          AND a.round = r.round`,
      [id],
    );
    const assignedIds = (assignments as Array<{ user_id: string }>).map(
      (row) => row.user_id,
    );
    expect(assignedIds).toHaveLength(3);
    const confirmer = topographers.find((item) =>
      assignedIds.includes(item.id),
    )!;
    expect(confirmer).toBeDefined();

    const cards = await dataSource.query(
      `SELECT kind FROM notifications
        WHERE recipient_user_id = $1 AND geo_object_id = $2
          AND kind = 'geo_track_delete_request'`,
      [confirmer.id, id],
    );
    expect(cards.length).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request/approve`)
      .set('Authorization', `Bearer ${confirmer.token}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(404);
  });

  it('экспорт KML с фото и без; послойный ZIP: имена и без пустых типов', async () => {
    const created = await createTrack(researcherToken, 'Линия для экспорта', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    createdTrackIds.push(String(created.body.id));

    const withoutPhotos = await request(app.getHttpServer())
      .get(
        `/api/geo/export.kml?bbox=${BBOX}&types=${pointCode},${lineCode}&photos=0`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(withoutPhotos.headers['content-type']).toContain('kml');
    expect(withoutPhotos.text).not.toContain('data:image/webp');
    expect(withoutPhotos.text).toContain('<Point>');
    expect(withoutPhotos.text).toContain('<LineString>');

    const withPhotos = await request(app.getHttpServer())
      .get(
        `/api/geo/export.kml?bbox=${BBOX}&types=${pointCode},${lineCode}&photos=1`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(withPhotos.text).toContain('data:image/webp;base64,');
    // Фото только у точки: у линии data-URI нет.
    const lineBlock = withPhotos.text.split('<Placemark>').find((block) =>
      block.includes('<LineString>'),
    );
    expect(lineBlock).toBeDefined();
    expect(lineBlock).not.toContain('data:image');

    const layeredGpx = await request(app.getHttpServer())
      .get(
        `/api/geo/export/layered?bbox=${BBOX}&types=${pointCode},${lineCode}&format=gpx`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    expect(layeredGpx.headers['content-type']).toContain('application/zip');
    const gpxEntries = readZipEntries(layeredGpx.body as Buffer);
    const gpxNames = gpxEntries.map((entry) => entry.name).sort();
    expect(gpxNames).toHaveLength(2);
    const pointGpx = gpxNames.find((name) =>
      new RegExp(`^ph_\\d{12}_${pointCode}\\.gpx$`).test(name),
    );
    const lineGpx = gpxNames.find((name) =>
      new RegExp(`^ph_\\d{12}_${lineCode}\\.gpx$`).test(name),
    );
    expect(pointGpx).toBeDefined();
    expect(lineGpx).toBeDefined();
    const stamps = new Set(gpxNames.map((name) => name.slice(3, 15)));
    expect(stamps.size).toBe(1);

    const layeredKml = await request(app.getHttpServer())
      .get(
        `/api/geo/export/layered?bbox=${BBOX}&types=${pointCode},${lineCode}&format=kml&photos=1`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    const kmlEntries = readZipEntries(layeredKml.body as Buffer);
    const pointKml = kmlEntries.find((entry) =>
      new RegExp(`^ph_\\d{12}_${pointCode}\\.kml$`).test(entry.name),
    );
    expect(pointKml?.data.toString('utf8')).toContain('data:image/webp;base64,');
    const lineKml = kmlEntries.find((entry) =>
      new RegExp(`^ph_\\d{12}_${lineCode}\\.kml$`).test(entry.name),
    );
    expect(lineKml?.data.toString('utf8')).not.toContain('data:image');

    // Настоящий KMZ: архив с doc.kml и файлами фото, а не KML с data-URI.
    const kmz = await request(app.getHttpServer())
      .get(
        `/api/geo/export.kmz?bbox=${BBOX}&types=${pointCode},${lineCode}&photos=1`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    expect(kmz.headers['content-type']).toContain('application/vnd.google-earth.kmz');
    const kmzEntries = readZipEntries(kmz.body as Buffer);
    const docKml = kmzEntries.find((entry) => entry.name === 'doc.kml');
    expect(docKml).toBeDefined();
    const docText = docKml!.data.toString('utf8');
    expect(docText).not.toContain('data:image');
    const photoEntry = kmzEntries.find((entry) => entry.name.startsWith('files/'));
    expect(photoEntry).toBeDefined();
    expect(docText).toContain(photoEntry!.name);

    // Послойный KMZ: каждый файл типа — сам архив с doc.kml.
    const layeredKmz = await request(app.getHttpServer())
      .get(
        `/api/geo/export/layered?bbox=${BBOX}&types=${pointCode},${lineCode}&format=kmz&photos=1`,
      )
      .set('Authorization', `Bearer ${researcherToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    const innerNames = readZipEntries(layeredKmz.body as Buffer)
      .map((entry) => entry.name)
      .sort();
    expect(innerNames).toHaveLength(2);
    expect(innerNames.every((name) => name.endsWith('.kmz'))).toBe(true);
  });

  it('дубль своей линии — 409, частичное наложение и чужая линия не мешают', async () => {
    const lineKml = (coordinates: string) => `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Линия</name><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark>
</Document></kml>`;
    const kml = lineKml('62.1,12.1 62.2,12.2 62.3,12.3');
    const first = await createTrack(researcherToken, 'Дубль линии 1', {
      buffer: Buffer.from(kml),
      filename: 'dup.kml',
    }).expect(201);
    createdTrackIds.push(String(first.body.id));

    const second = await createTrack(researcherToken, 'Дубль линии 2', {
      buffer: Buffer.from(kml),
      filename: 'dup.kml',
    }).expect(409);
    expect(String(second.body.message)).toContain('совпадает');
    expect(String(second.body.message)).toContain('дублировать свои треки нельзя');

    // С 25.12.2026 частичное наложение своих неутверждённых треков — часть
    // схемы: такие участки сливаются при утверждении, отказ только за 100%.
    const partial = await createTrack(researcherToken, 'Частичное наложение', {
      buffer: Buffer.from(
        lineKml('62.1,12.1 62.4,12.4 62.5,12.5'),
      ),
      filename: 'partial.kml',
    }).expect(201);
    createdTrackIds.push(String(partial.body.id));

    // Тот же трек у другого автора — не дубль: сравниваем только свои линии.
    const other = await createTrack(outsiderToken, 'Та же линия другого', {
      buffer: Buffer.from(kml),
      filename: 'dup.kml',
    }).expect(201);
    createdTrackIds.push(String(other.body.id));
  });

  it('одно фото: второе сразу — 400; снятие по UUID удаляет файл', async () => {
    const photoA = await makeJpeg('#112233');
    const photoB = await makeJpeg('#445566');
    const kml = uniqueLineKml();

    const twoPhotos = await request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('typeCode', lineCode)
      .field('description', 'Два фото')
      .attach('file', Buffer.from(kml), 'line.kml')
      .attach('photos', photoA, 'a.jpg')
      .attach('photos', photoB, 'b.jpg')
      .expect(400);
    expect(String(twoPhotos.body.message)).toContain('только одно фото');

    const created = await request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('typeCode', lineCode)
      .field('description', 'Одно фото')
      .attach('file', Buffer.from(uniqueLineKml()), 'line.kml')
      .attach('photos', photoA, 'a.jpg')
      .expect(201);
    createdTrackIds.push(String(created.body.id));
    expect(created.body.properties.photos).toHaveLength(1);
    const photoId = created.body.properties.photoItems[0].id as string;
    const photoUrl = created.body.properties.photos[0] as string;
    const fileName = photoUrl.split('/').pop()!;
    const filePath = join(UPLOADS_DIR, 'photos', fileName);
    expect(existsSync(filePath)).toBe(true);

    const removed = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${created.body.id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('removePhotoIds', photoId)
      .expect(200);
    expect(removed.body.properties.photos).toEqual([]);
    expect(removed.body.properties.photoItems).toEqual([]);
    expect(existsSync(filePath)).toBe(false);
  });

  it('высоты из KML и GPX: профиль в БД, геометрия двумерная, API без поля', async () => {
    const elevationOf = async (
      id: string,
    ): Promise<{
      profile: unknown;
      coordinates: number[][];
    }> => {
      const rows = await dataSource.query(
        `SELECT elevation_profile, ST_AsGeoJSON(geom) AS geojson
           FROM geo_objects WHERE id = $1`,
        [id],
      );
      const geometry = JSON.parse(rows[0].geojson as string) as {
        coordinates: number[][];
      };
      return {
        profile: rows[0].elevation_profile,
        coordinates: geometry.coordinates,
      };
    };

    const kmlWithAlt = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><LineString><coordinates>72.1,22.1,100 72.2,22.2 72.3,22.3,300</coordinates></LineString></Placemark>
</Document></kml>`;
    const created = await createTrack(researcherToken, 'Трек с высотами', {
      buffer: Buffer.from(kmlWithAlt),
      filename: 'heights.kml',
    }).expect(201);
    const id = String(created.body.id);
    createdTrackIds.push(id);

    // Поле наружу не отдаём: ни в корне, ни в properties.
    expect(created.body.elevationProfile).toBeUndefined();
    expect(created.body.properties.elevationProfile).toBeUndefined();

    const stored = await elevationOf(id);
    expect(stored.profile).toEqual([[100, null, 300]]);
    // Топология и геометрия двумерные: у вершин только lon и lat.
    expect(stored.coordinates.every((pair) => pair.length === 2)).toBe(true);

    // GPX: высоты из <ele>, пропуск остаётся null на своей вершине.
    const gpxWithAlt = `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>
      <trkpt lat="22.5" lon="72.5"><ele>200</ele></trkpt>
      <trkpt lat="22.6" lon="72.6"/>
      <trkpt lat="22.7" lon="72.7"><ele>250.5</ele></trkpt>
    </trkseg></trk></gpx>`;
    const fromGpx = await createTrack(researcherToken, 'GPX с высотами', {
      buffer: Buffer.from(gpxWithAlt),
      filename: 'heights.gpx',
    }).expect(201);
    createdTrackIds.push(String(fromGpx.body.id));
    expect((await elevationOf(String(fromGpx.body.id))).profile).toEqual([
      [200, null, 250.5],
    ]);

    // Файл без высот — SQL NULL, а не [[null]].
    const flatKml = `<kml><Placemark><LineString><coordinates>73.1,23.1 73.2,23.2</coordinates></LineString></Placemark></kml>`;
    const flat = await createTrack(researcherToken, 'Трек без высот', {
      buffer: Buffer.from(flatKml),
      filename: 'flat.kml',
    }).expect(201);
    createdTrackIds.push(String(flat.body.id));
    expect((await elevationOf(String(flat.body.id))).profile).toBeNull();

    // Автор до утверждения меняет геометрию: профиль следует за ней.
    const replacement = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .attach(
        'file',
        Buffer.from(
          `<kml><Placemark><LineString><coordinates>74.1,24.1,50 74.2,24.2,60</coordinates></LineString></Placemark></kml>`,
        ),
        'replacement.kml',
      )
      .expect(200);
    expect(replacement.body.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [74.1, 24.1],
        [74.2, 24.2],
      ],
    });
    expect((await elevationOf(id)).profile).toEqual([[50, 60]]);

    // Новая геометрия без высот обнуляет старый профиль в SQL NULL.
    const flattened = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .attach(
        'file',
        Buffer.from(
          `<kml><Placemark><LineString><coordinates>75.1,25.1 75.2,25.2</coordinates></LineString></Placemark></kml>`,
        ),
        'flattened.kml',
      )
      .expect(200);
    expect(flattened.body.geometry.type).toBe('LineString');
    expect((await elevationOf(id)).profile).toBeNull();
  });

  it('топология собирается из принятых треков: узлы, рёбра, сети и пересчёт при удалении', async () => {
    const lineKml = (coordinates: string) =>
      `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark>
</Document></kml>`;

    const approve = async (trackId: string): Promise<void> => {
      await request(app.getHttpServer())
        .post(`/api/geo/tracks/${trackId}/approve`)
        .set('Authorization', `Bearer ${topographers[0]!.token}`)
        .expect(200);
    };

    const box = (): Promise<Array<{ network: string; lng: number; lat: number }>> =>
      dataSource.query(
        `SELECT network, ST_X(geom) AS lng, ST_Y(geom) AS lat
           FROM topology_nodes
          WHERE geom && ST_MakeEnvelope(79.99, 29.89, 80.21, 30.11, 4326)`,
      );
    const edgesInBox = (): Promise<Array<{ network: string; type_id: string }>> =>
      dataSource.query(
        `SELECT network, type_id::text AS type_id
           FROM topology_edges
          WHERE geom && ST_MakeEnvelope(79.99, 29.89, 80.21, 30.11, 4326)`,
      );

    const horizontal = await createTrack(
      researcherToken,
      'Топология: горизонталь',
      {
        buffer: Buffer.from(lineKml('80.0,30.0 80.2,30.0')),
        filename: 'topo-h.kml',
      },
    ).expect(201);
    const horizontalId = String(horizontal.body.id);
    createdTrackIds.push(horizontalId);
    const vertical = await createTrack(researcherToken, 'Топология: вертикаль', {
      buffer: Buffer.from(lineKml('80.1,29.9 80.1,30.1')),
      filename: 'topo-v.kml',
    }).expect(201);
    const verticalId = String(vertical.body.id);
    createdTrackIds.push(verticalId);

    // Сырые треки в граф не входят.
    expect(await box()).toHaveLength(0);
    expect(await edgesInBox()).toHaveLength(0);

    await approve(horizontalId);
    await approve(verticalId);

    const nodes = await box();
    expect(nodes).toHaveLength(5);
    expect(nodes.filter((node) => node.network === 'main')).toHaveLength(5);
    expect(
      nodes.filter(
        (node) =>
          Math.abs(Number(node.lng) - 80.1) < 1e-6 &&
          Math.abs(Number(node.lat) - 30.0) < 1e-6,
      ),
    ).toHaveLength(1);
    const edges = await edgesInBox();
    expect(edges).toHaveLength(4);
    expect(
      edges.every(
        (edge) => edge.network === 'main' && edge.type_id === lineTypeId,
      ),
    ).toBe(true);

    // Лыжная линия пересекает основную, но сети не делят узел.
    const skiTypeRows = await dataSource.query(
      `SELECT id::text AS id FROM geo_types WHERE code = 'ski_track'`,
    );
    const skiTypeId = String(skiTypeRows[0]?.id ?? '');
    const ski = await createTrack(
      researcherToken,
      'Топология: лыжня',
      {
        buffer: Buffer.from(lineKml('80.05,30.05 80.15,30.05')),
        filename: 'topo-ski.kml',
      },
      { typeCode: 'ski_track' },
    ).expect(201);
    const skiId = String(ski.body.id);
    createdTrackIds.push(skiId);
    await approve(skiId);

    const nodesWithSki = await box();
    expect(nodesWithSki).toHaveLength(7);
    expect(nodesWithSki.filter((node) => node.network === 'main')).toHaveLength(
      5,
    );
    expect(nodesWithSki.filter((node) => node.network === 'ski')).toHaveLength(
      2,
    );
    expect(
      nodesWithSki.some(
        (node) =>
          Math.abs(Number(node.lng) - 80.1) < 1e-6 &&
          Math.abs(Number(node.lat) - 30.05) < 1e-6,
      ),
    ).toBe(false);
    const edgesWithSki = await edgesInBox();
    expect(edgesWithSki).toHaveLength(5);
    expect(edgesWithSki.filter((edge) => edge.network === 'main')).toHaveLength(
      4,
    );
    const skiEdges = edgesWithSki.filter((edge) => edge.network === 'ski');
    expect(skiEdges).toHaveLength(1);
    expect(skiEdges[0]!.type_id).toBe(skiTypeId);

    // Удаление принятого трека пересчитывает граф: его рёбра и ненужные
    // узлы уходят, оставшаяся вертикаль снова целая (один отрезок).
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${horizontalId}/delete-request`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(204);
    const assignments = await dataSource.query(
      `SELECT a.user_id
         FROM geo_delete_request_assignments a
         JOIN geo_delete_requests r ON r.id = a.request_id
        WHERE r.geo_object_id = $1 AND r.status = 'pending'
          AND a.round = r.round`,
      [horizontalId],
    );
    const assignedIds = (assignments as Array<{ user_id: string }>).map(
      (row) => row.user_id,
    );
    const confirmer = topographers.find((item) =>
      assignedIds.includes(item.id),
    )!;
    expect(confirmer).toBeDefined();
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${horizontalId}/delete-request/approve`)
      .set('Authorization', `Bearer ${confirmer.token}`)
      .expect(204);

    const nodesAfterDelete = await box();
    expect(nodesAfterDelete).toHaveLength(4);
    expect(
      nodesAfterDelete.filter((node) => node.network === 'main'),
    ).toHaveLength(2);
    expect(
      nodesAfterDelete.filter((node) => node.network === 'ski'),
    ).toHaveLength(2);
    expect(
      nodesAfterDelete.some(
        (node) =>
          Math.abs(Number(node.lng) - 80.0) < 1e-6 &&
          Math.abs(Number(node.lat) - 30.0) < 1e-6,
      ),
    ).toBe(false);
    const edgesAfterDelete = await edgesInBox();
    expect(edgesAfterDelete).toHaveLength(2);
    expect(
      edgesAfterDelete.filter((edge) => edge.network === 'main'),
    ).toHaveLength(1);
    expect(
      edgesAfterDelete.filter((edge) => edge.network === 'ski'),
    ).toHaveLength(1);

    // Топограф меняет тип утверждённого трека: вертикаль уходит в лыжную
    // сеть, пересекается с лыжнёй и пересобирает граф уже как ski.
    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${verticalId}`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .field('typeCode', 'ski_track')
      .expect(200);

    const nodesAfterType = await box();
    expect(nodesAfterType).toHaveLength(5);
    expect(nodesAfterType.every((node) => node.network === 'ski')).toBe(true);
    expect(
      nodesAfterType.some(
        (node) =>
          Math.abs(Number(node.lng) - 80.1) < 1e-6 &&
          Math.abs(Number(node.lat) - 30.05) < 1e-6,
      ),
    ).toBe(true);
    const edgesAfterType = await edgesInBox();
    expect(edgesAfterType).toHaveLength(4);
    expect(
      edgesAfterType.every(
        (edge) =>
          edge.network === 'ski' &&
          edge.type_id === skiTypeId,
      ),
    ).toBe(true);
  });

  it('трек «туда-обратно» сворачивается до одной линии и не задваивает рёбра топологии', async () => {
    const lineKml = (coordinates: string) =>
      `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark>
</Document></kml>`;

    const created = await createTrack(researcherToken, 'Трек туда-обратно', {
      buffer: Buffer.from(
        lineKml('80.3,30.3 80.4,30.3 80.3,30.3'),
      ),
      filename: 'out-and-back.kml',
    }).expect(201);
    const trackId = String(created.body.id);
    createdTrackIds.push(trackId);

    // Геометрия сохранена уже свёрнутой: одна линия A→B без обратного прохода.
    const stored = await dataSource.query(
      `SELECT ST_AsGeoJSON(geom) AS geojson,
              ST_NPoints(geom) AS npoints,
              ST_Length(geom::geography) AS length_m
         FROM geo_objects WHERE id = $1`,
      [trackId],
    );
    const geometry = JSON.parse(stored[0].geojson as string) as {
      type: string;
      coordinates: [number, number][];
    };
    expect(geometry.type).toBe('LineString');
    expect(Number(stored[0].npoints)).toBe(2);
    expect(geometry.coordinates).toHaveLength(2);
    expect(geometry.coordinates[0]![0]).toBeCloseTo(80.3, 8);
    expect(geometry.coordinates[0]![1]).toBeCloseTo(30.3, 8);
    expect(geometry.coordinates[1]![0]).toBeCloseTo(80.4, 8);
    expect(geometry.coordinates[1]![1]).toBeCloseTo(30.3, 8);

    const expected = await dataSource.query(
      `SELECT ST_Distance(
                ST_SetSRID(ST_MakePoint(80.3, 30.3), 4326)::geography,
                ST_SetSRID(ST_MakePoint(80.4, 30.3), 4326)::geography
              ) AS length_m`,
    );
    const expectedLength = Number(expected[0].length_m);
    expect(
      Math.abs(Number(stored[0].length_m) - expectedLength),
    ).toBeLessThan(1);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/approve`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);

    // В топологии одна линия A→B: одно ребро и два узла, без задвоения.
    const edges = (await dataSource.query(
      `SELECT network, type_id::text AS type_id,
              ST_Length(geom::geography) AS length_m
         FROM topology_edges
        WHERE geom && ST_MakeEnvelope(80.29, 30.29, 80.41, 30.31, 4326)`,
    )) as Array<{
      network: string;
      type_id: string;
      length_m: string | number;
    }>;
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      network: 'main',
      type_id: lineTypeId,
    });
    expect(
      Math.abs(Number(edges[0]!.length_m) - expectedLength),
    ).toBeLessThan(1);

    const nodes = await dataSource.query(
      `SELECT id FROM topology_nodes
        WHERE geom && ST_MakeEnvelope(80.29, 30.29, 80.41, 30.31, 4326)`,
    );
    expect(nodes).toHaveLength(2);
  });

  it('развилка и точка из трека: geo_track_forks, arms, track_id и права', async () => {
    const pointKml = (lng: number, lat: number, name: string): Buffer =>
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>${name}</name>
    <Point><coordinates>${lng},${lat}</coordinates></Point>
  </Placemark>
</Document></kml>`,
      );

    const track = await createTrack(researcherToken, 'Трек с развилкой', {
      buffer: Buffer.from(LINE_KML),
      filename: 'line.kml',
    }).expect(201);
    const trackId = String(track.body.id);
    createdTrackIds.push(trackId);

    const forkPhoto = await makeJpeg('#336699');
    const fork = await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/forks`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('arms', '4')
      .field('description', 'Развилка e2e')
      .attach('file', pointKml(60.771, 10.771, 'Развилка'), 'fork.kml')
      .attach('photos', forkPhoto, 'fork.jpg')
      .expect(201);
    expect(fork.body).toMatchObject({
      trackId,
      arms: 4,
      description: 'Развилка e2e',
    });
    expect(typeof fork.body.photoUrl).toBe('string');
    const forkRows = await dataSource.query(
      `SELECT track_id::text AS "trackId", arms, description,
              ST_X(geom)::float8 AS lng, ST_Y(geom)::float8 AS lat
         FROM geo_track_forks WHERE id = $1`,
      [fork.body.id],
    );
    expect(forkRows[0]).toMatchObject({
      trackId,
      arms: 4,
      description: 'Развилка e2e',
      lng: 60.771,
      lat: 10.771,
    });
    // Фото развилки живёт в общем складе `photos`.
    const forkPhotoRows = await dataSource.query(
      `SELECT p.url AS url
         FROM geo_track_forks f
         JOIN photos p ON p.id = f.photo_id
        WHERE f.id = $1`,
      [fork.body.id],
    );
    expect(forkPhotoRows[0]?.url).toBe(fork.body.photoUrl);
    // Развилка — не geo_objects: самостоятельной точки на этих координатах нет.
    const forkGeo = await dataSource.query(
      `SELECT id FROM geo_objects
        WHERE GeometryType(geom) = 'POINT'
          AND ST_X(geom) = 60.771 AND ST_Y(geom) = 10.771`,
    );
    expect(forkGeo).toHaveLength(0);

    // Пять лучей разрешены (миграция 154): развилка создаётся и попадает в БД.
    const five = await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/forks`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('arms', '5')
      .field('description', 'Пять лучей')
      .attach('file', pointKml(60.773, 10.773, 'Пять'), 'fork.kml')
      .expect(201);
    expect(five.body).toMatchObject({
      trackId,
      arms: 5,
      description: 'Пять лучей',
    });
    const fiveRows = await dataSource.query(
      `SELECT arms, ST_X(geom)::float8 AS lng, ST_Y(geom)::float8 AS lat
         FROM geo_track_forks WHERE id = $1`,
      [five.body.id],
    );
    expect(fiveRows[0]).toMatchObject({
      arms: 5,
      lng: 60.773,
      lat: 10.773,
    });

    // Семёрка лучей невалидна.
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/forks`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('arms', '7')
      .field('description', 'Семь лучей')
      .attach('file', pointKml(60.775, 10.775, 'Семь'), 'fork.kml')
      .expect(400);

    // Чужой трек обрастать развилками нельзя.
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/forks`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .field('arms', '3')
      .field('description', 'Чужая развилка')
      .attach('file', pointKml(60.774, 10.774, 'Чужая'), 'fork.kml')
      .expect(403);

    // Развилки окна карты: видны все, с координатами, описанием и фото.
    const forksInWindow = await request(app.getHttpServer())
      .get('/api/geo/forks')
      .query({ bbox: BBOX })
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    const markers = forksInWindow.body.forks as Array<{
      id: string;
      trackId: string;
      arms: number;
      lng: number;
      lat: number;
      description: string | null;
      photoUrl: string | null;
      createdAt: string;
    }>;
    const marker = markers.find((item) => item.id === String(fork.body.id));
    expect(marker).toMatchObject({
      id: String(fork.body.id),
      trackId,
      arms: 4,
      lng: 60.771,
      lat: 10.771,
      description: 'Развилка e2e',
      photoUrl: fork.body.photoUrl,
    });
    expect(typeof marker!.createdAt).toBe('string');
    const fiveMarker = markers.find((item) => item.id === String(five.body.id));
    expect(fiveMarker).toMatchObject({
      trackId,
      arms: 5,
      lng: 60.773,
      lat: 10.773,
      description: 'Пять лучей',
      photoUrl: null,
    });
    // Порядок стабильный — по возрастанию id.
    const markerIds = markers.map((item) => BigInt(item.id));
    expect(markerIds).toEqual(
      [...markerIds].sort((first, second) =>
        first < second ? -1 : first > second ? 1 : 0,
      ),
    );

    // Развилки вне окна не возвращаются.
    const forksOutside = await request(app.getHttpServer())
      .get('/api/geo/forks')
      .query({ bbox: '0,0,1,1' })
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    expect(forksOutside.body.forks).toEqual([]);

    // Ручка под тем же JWT-guard, что и остальные гео-ручки.
    await request(app.getHttpServer())
      .get('/api/geo/forks')
      .query({ bbox: BBOX })
      .expect(401);

    const point = await request(app.getHttpServer())
      .post('/api/geo/points')
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('typeCode', pointCode)
      .field('description', 'Точка из трека')
      .field('trackId', trackId)
      .attach('file', pointKml(60.772, 10.772, 'Точка'), 'point.kml')
      .expect(201);
    const pointObjectId = String(point.body.id);
    createdTrackIds.push(pointObjectId);
    const pointRows = await dataSource.query(
      `SELECT track_id::text AS "trackId" FROM geo_objects WHERE id = $1`,
      [pointObjectId],
    );
    expect(pointRows[0].trackId).toBe(trackId);
  });
});

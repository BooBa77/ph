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
import { GeoService } from './../src/geo/geo.service';
import { TopologyService } from './../src/topology/topology.service';

/**
 * Приёмка треков топографами (e2e, 15.12.2026).
 *
 * Проверяем весь путь на живой БД: любой участник публикует трек (GPX + фото)
 * и получает до трёх случайных топографов; топограф утверждает или снимает;
 * автор видит уведомления; правка до утверждения работает; через неделю
 * круг переназначается. История пишется в `project_history`.
 */
describe('Приёмка гео-треков (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let moduleFixture: TestingModule;
  let geoService: GeoService;

  let researcherId: string;
  let researcherToken: string;
  let outsiderToken: string;
  const topographers: Array<{ id: string; token: string }> = [];
  const allUserIds: string[] = [];
  const createdTrackIds: string[] = [];
  let typeId: string;
  let typeCode: string;

  let lastCode: string | null = null;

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

  function gpx(lat: number, lon: number): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>e2e</name><trkseg>
    <trkpt lat="${lat}" lon="${lon}"/>
    <trkpt lat="${lat + 0.01}" lon="${lon + 0.01}"/>
  </trkseg></trk>
</gpx>`;
  }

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

  let geometryCounter = 0;

  function createTrack(
    token: string,
    name: string,
    extra: {
      lat?: number;
      lon?: number;
      photo?: Buffer;
      type?: string;
    } = {},
  ) {
    geometryCounter += 1;
    const lat = extra.lat ?? 52.5 + geometryCounter * 0.001;
    const lon = extra.lon ?? 106.5 + geometryCounter * 0.001;
    const builder = request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${token}`)
      .field('name', name)
      .field('typeCode', extra.type ?? typeCode)
      .field('description', 'Описание e2e')
      .attach('file', Buffer.from(gpx(lat, lon)), 'track.gpx');

    if (extra.photo) {
      builder.attach('photos', extra.photo, 'photo.jpg');
    }

    return builder;
  }

  beforeAll(async () => {
    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SmtpService)
      .useValue({ sendEmail: vi.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    geoService = moduleFixture.get(GeoService);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const researcher = await login(
      `geo-review-researcher-${Date.now()}@example.com`,
    );
    researcherId = researcher.id;
    researcherToken = researcher.token;

    for (let i = 0; i < 4; i += 1) {
      const cartographer = await login(
        `geo-review-cartographer-${i}-${Date.now()}@example.com`,
      );
      topographers.push(cartographer);
      await dataSource.query(
        `INSERT INTO user_group_members (group_code, user_id)
         VALUES ('topographers', $1)
         ON CONFLICT DO NOTHING`,
        [cartographer.id],
      );
    }

    const outsider = await login(`geo-review-outside-${Date.now()}@example.com`);
    outsiderToken = outsider.token;

    allUserIds.push(
      researcherId,
      outsider.id,
      ...topographers.map((item) => item.id),
    );

    typeCode = `e2e-review-line-${Date.now()}`;
    const insertedType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Дорога двухколейная', 'line', 'road', '#8b5a2b', 999)
       RETURNING id`,
      [typeCode],
    );
    typeId = String(insertedType[0].id);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      const trackNames = createdTrackIds.length
        ? await dataSource.query(
            'SELECT name FROM geo_objects WHERE id = ANY($1::bigint[])',
            [createdTrackIds],
          )
        : [];

      await dataSource.query(
        `DELETE FROM notifications
          WHERE recipient_user_id = ANY($1::uuid[])
             OR subject_user_id = ANY($1::uuid[])`,
        [allUserIds],
      );
      await dataSource.query(
        `DELETE FROM project_history
          WHERE geo_object_id = ANY($1::bigint[])
             OR actor_user_id = ANY($2::uuid[])
             OR geo_object_name = ANY($3::text[])`,
        [
          createdTrackIds,
          allUserIds,
          trackNames.map((row: { name: string }) => row.name),
        ],
      );
      await dataSource.query('DELETE FROM geo_objects WHERE type_id = $1', [
        typeId,
      ]);
      // Тестовые принятые треки удалены прямым SQL — пересобираем граф,
      // чтобы рёбра не держали тестовый тип и не искажали данные стенда.
      await new TopologyService(dataSource).rebuild();
      await dataSource.query('DELETE FROM geo_types WHERE id = $1', [typeId]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
    }
    await app?.close();
  });

  it('участник публикует трек: 3 случайных топографа, уведомления и история', async () => {
    const response = await createTrack(researcherToken, 'e2e-гео-трек первый', {
      photo: await makeJpeg(),
    }).expect(201);

    const id = String(response.body.id);
    createdTrackIds.push(id);

    expect(response.body.properties.name).toMatch(
      /^Дорога двухколейная \d{12}$/,
    );
    expect(response.body.properties.photos).toHaveLength(1);
    expect(response.body.properties.photos[0]).toMatch(
      /^\/api\/uploads\/photos\/[0-9a-f-]{36}\.webp$/,
    );
    expect(response.body.properties.review).toMatchObject({
      round: 1,
      approvedAt: null,
      approvedBy: null,
    });
    expect(response.body.properties.review.assignees).toHaveLength(3);

    const assigneeIds = response.body.properties.review.assignees.map(
      (item: { id: string }) => item.id,
    );
    expect(new Set(assigneeIds).size).toBe(3);
    expect(assigneeIds).not.toContain(researcherId);

    const assignedTopographer = topographers.find((item) =>
      assigneeIds.includes(item.id),
    )!;

    const notifications = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${assignedTopographer.token}`)
      .expect(200);
    const geoNotifications = notifications.body.geo as Array<{
      kind: string;
      geoObjectId: string | null;
      subjectUserId: string | null;
    }>;
    const reviewCard = geoNotifications.find(
      (item) => item.kind === 'geo_track_review' && item.geoObjectId === id,
    );
    expect(reviewCard).toBeDefined();
    expect(reviewCard?.subjectUserId).toBe(researcherId);

    const history = await dataSource.query(
      `SELECT event FROM project_history WHERE geo_object_id = $1 ORDER BY id`,
      [id],
    );
    expect(history.map((row: { event: string }) => row.event)).toEqual(
      expect.arrayContaining(['geo_track_created', 'geo_review_assigned']),
    );

    const files = await dataSource.query(
      `SELECT count(*)::int AS count
         FROM geo_objects WHERE id = $1 AND photo_id IS NOT NULL`,
      [id],
    );
    expect(files[0].count).toBe(1);
  });

  it('топограф одобряет; автору уведомление, остальные запросы сняты', async () => {
    const created = await createTrack(researcherToken, 'e2e-гео-трек на утверждение');
    const id = String(created.body.id);
    createdTrackIds.push(id);

    const assignees = created.body.properties.review.assignees as Array<{
      id: string;
    }>;
    // С 18.12.2026 утвердить может любой топограф, а не только назначенный.
    const approver = topographers.find(
      (item) => !assignees.some((assignee) => assignee.id === item.id),
    )!;

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(403);

    const approved = await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);

    expect(approved.body.properties.review.approvedAt).not.toBeNull();
    expect(approved.body.properties.review.approvedBy.id).toBe(approver.id);

    const cards = await dataSource.query(
      `SELECT kind, recipient_user_id FROM notifications WHERE geo_object_id = $1 ORDER BY kind`,
      [id],
    );
    expect(
      cards.filter((row: { kind: string }) => row.kind === 'geo_track_review'),
    ).toHaveLength(0);
    expect(
      cards.filter(
        (row: { kind: string; recipient_user_id: string }) =>
          row.kind === 'geo_track_approved' &&
          row.recipient_user_id === researcherId,
      ),
    ).toHaveLength(1);

    const history = await dataSource.query(
      `SELECT event FROM project_history WHERE geo_object_id = $1`,
      [id],
    );
    expect(history.map((row: { event: string }) => row.event)).toContain(
      'geo_track_approved',
    );
  });

  it('правка до утверждения работает, чужой не может править', async () => {
    const created = await createTrack(researcherToken, 'e2e-гео-трек до правки', {
      lat: 53,
      lon: 107,
    });
    const id = String(created.body.id);
    createdTrackIds.push(id);

    const updated = await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('name', 'e2e-гео-трек после правки')
      .field('description', 'Новое описание')
      .attach('file', Buffer.from(gpx(54, 108)), 'new.gpx')
      .expect(200);

    expect(updated.body.properties.name).toBe(created.body.properties.name);
    expect(updated.body.properties.description).toBe('Новое описание');
    expect(updated.body.geometry.coordinates[0]).toEqual([108, 54]);

    await request(app.getHttpServer())
      .patch(`/api/geo/tracks/${id}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .field('name', 'Чужая правка')
      .expect(403);
  });

  it('топограф отклоняет и трек удаляется везде, автору уведомление, история остаётся', async () => {
    const created = await createTrack(researcherToken, 'e2e-гео-трек на отказ');
    const id = String(created.body.id);
    createdTrackIds.push(id);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/reject`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ verdict: 'adequate' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/reject`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .send({ verdict: 'adequate' })
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(404);

    const remaining = await dataSource.query(
      'SELECT count(*)::int AS count FROM geo_objects WHERE id = $1',
      [id],
    );
    expect(remaining[0].count).toBe(0);

    const rejectedCards = await dataSource.query(
      `SELECT kind, recipient_user_id FROM notifications
        WHERE recipient_user_id = $1 AND kind = 'geo_track_rejected'`,
      [researcherId],
    );
    expect(rejectedCards.length).toBeGreaterThan(0);

    const history = await dataSource.query(
      `SELECT event, geo_object_id, geo_object_name, details
         FROM project_history
        WHERE event = 'geo_track_rejected'
          AND details->>'geoObjectId' = $1`,
      [id],
    );
    expect(history).toHaveLength(1);
    expect(history[0].geo_object_id).toBeNull();
    expect(history[0].geo_object_name).toBe(created.body.properties.name);
  });

  it('через неделю без решения круг переназначается, трек остаётся опубликованным', async () => {
    const created = await createTrack(researcherToken, 'e2e-гео-трек просроченный');
    const id = String(created.body.id);
    createdTrackIds.push(id);

    await dataSource.query(
      `UPDATE geo_objects SET review_due_at = now() - interval '1 day' WHERE id = $1`,
      [id],
    );

    const processed = await geoService.expireDueReviews();
    expect(processed).toBeGreaterThanOrEqual(1);

    const track = await dataSource.query(
      `SELECT review_round, review_due_at FROM geo_objects WHERE id = $1`,
      [id],
    );
    expect(track[0].review_round).toBe(2);
    expect(track[0].review_due_at).not.toBeNull();

    const rounds = await dataSource.query(
      `SELECT round, count(*)::int AS count
         FROM geo_review_assignments
        WHERE geo_object_id = $1
        GROUP BY round ORDER BY round`,
      [id],
    );
    expect(rounds).toEqual([
      { round: 1, count: 3 },
      { round: 2, count: 3 },
    ]);

    const reviewCards = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_review'`,
      [id],
    );
    expect(reviewCards[0].count).toBe(3);

    const history = await dataSource.query(
      `SELECT event FROM project_history WHERE geo_object_id = $1`,
      [id],
    );
    expect(history.map((row: { event: string }) => row.event)).toEqual(
      expect.arrayContaining(['geo_review_expired', 'geo_review_assigned']),
    );

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
  });

  it('любой участник добавляет трек, точечный тип не годится, имя можно не вводить', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .field('typeCode', typeCode)
      .field('description', 'Трек без названия')
      .attach('file', Buffer.from(gpx(52, 106)), 'track.gpx')
      .expect(201);
    createdTrackIds.push(String(created.body.id));

    expect(created.body.properties.name).toMatch(
      /^Дорога двухколейная \d{12}$/,
    );

    await request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${researcherToken}`)
      .field('name', 'Не тот тип')
      .field('typeCode', 'hut')
      .attach('file', Buffer.from(gpx(52, 106)), 'track.gpx')
      .expect(400);
  });

  it('чат трека: текст, автор и порядок от новых к старым', async () => {
    const created = await createTrack(researcherToken, 'e2e-трек с чатом');
    const id = String(created.body.id);
    createdTrackIds.push(id);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200)
      .expect({ messages: [] });

    const first = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ body: 'Первый: тропа сухая' })
      .expect(201);
    expect(first.body.body).toBe('Первый: тропа сухая');
    expect(first.body.author.id).toBeTruthy();
    expect(first.body.author.avatarUrl).toBeNull();

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ body: '  Второй: появился завал  ' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ body: '   ' })
      .expect(400);

    const listed = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    const messages = listed.body.messages as Array<{
      body: string;
      author: { id: string };
    }>;
    expect(messages.map((message) => message.body)).toEqual([
      'Второй: появился завал',
      'Первый: тропа сухая',
    ]);
  });

  it('удаление утверждённого трека — запрос трём топографам, подтверждает любой', async () => {
    const created = await createTrack(researcherToken, 'e2e-старый трек');
    const id = String(created.body.id);
    createdTrackIds.push(id);

    const approver = topographers[0]!;
    const requester = topographers[1]!;

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request`)
      .set('Authorization', `Bearer ${requester.token}`)
      .expect(204);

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
    expect(assignedIds).not.toContain(requester.id);
    expect(assignedIds).not.toContain(researcherId);

    const confirmer = topographers.find((item) =>
      assignedIds.includes(item.id),
    )!;
    expect(confirmer).toBeDefined();

    const reviewerCards = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${confirmer.token}`)
      .expect(200);
    expect(
      reviewerCards.body.geo.some(
        (card: { kind: string; geoObjectId: string | null }) =>
          card.kind === 'geo_track_delete_request' && card.geoObjectId === id,
      ),
    ).toBe(true);

    const authorCards = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(200);
    expect(
      authorCards.body.geo.some(
        (card: { kind: string; geoObjectId: string | null }) =>
          card.kind === 'geo_track_delete_requested' && card.geoObjectId === id,
      ),
    ).toBe(true);

    const history = await dataSource.query(
      `SELECT event FROM project_history WHERE geo_object_id = $1`,
      [id],
    );
    expect(history.map((row: { event: string }) => row.event)).toContain(
      'geo_track_delete_requested',
    );

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request/approve`)
      .set('Authorization', `Bearer ${requester.token}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request/approve`)
      .set('Authorization', `Bearer ${confirmer.token}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .expect(404);

    const deletedCards = await dataSource.query(
      `SELECT kind FROM notifications
        WHERE recipient_user_id = $1 AND kind = 'geo_track_deleted'`,
      [researcherId],
    );
    expect(deletedCards.length).toBeGreaterThan(0);
  });
});

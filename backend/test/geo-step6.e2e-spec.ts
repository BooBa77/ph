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
import { GeoEventsService } from './../src/geo/geo-events.service';
import { TopologyService } from './../src/topology/topology.service';

const ADMIN_ID = 'a0000000-0000-4000-8000-0000000000ad';

vi.hoisted(() => {
  process.env.ADMIN_USER_IDS = 'a0000000-0000-4000-8000-0000000000ad';
});

/**
 * «Тропы», шаг 6 (e2e на живой БД, 18.12.2026).
 *
 * Проверяем: топограф правит описание, тип и фото точки и линии через
 * PATCH без согласований; пользователь предлагает фото, сообщение в чате,
 * само фото видно только топографу, уведомления получают три топографа по
 * правилам активного комплекта и присутствия; «Выбрать эту» заменяет фото
 * и сообщение, «Нет» удаляет и то, и другое; на 38-м дизлайке удаляются
 * непринятые объекты, закрываются публикация, чаты и предложения фото,
 * админ получает уведомление.
 */
describe('Тропы: шаг 6 — фото-предложения, правка карточки, защита (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let geoEvents: GeoEventsService;

  let author: { id: string; token: string };
  let other: { id: string; token: string };
  const topographers: Array<{ id: string; token: string }> = [];
  const allUserIds: string[] = [];
  const createdIds: string[] = [];
  const typeIds: string[] = [];
  let lineTypeA: string;
  let lineTypeB: string;
  let pointTypeA: string;
  let pointTypeB: string;
  let lastCode: string | null = null;
  let counter = 0;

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

  async function makeJpeg(bg = '#3366aa'): Promise<Buffer> {
    return sharp({
      create: {
        width: 320,
        height: 320,
        channels: 3,
        background: bg,
      },
    })
      .jpeg()
      .toBuffer();
  }

  function gpx(lat: number, lon: number): Buffer {
    return Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>e2e</name><trkseg>
    <trkpt lat="${lat}" lon="${lon}"/>
    <trkpt lat="${lat + 0.01}" lon="${lon + 0.01}"/>
  </trkseg></trk>
</gpx>`,
    );
  }

  function pointKml(lat: number, lon: number): Buffer {
    return Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Точка e2e</name>
    <Point><coordinates>${lon},${lat}</coordinates></Point>
  </Placemark>
</Document></kml>`,
    );
  }

  function createTrack(
    token: string,
    typeCode: string,
    photo?: Buffer,
    description = 'Описание e2e',
  ) {
    counter += 1;
    const builder = request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${token}`)
      .field('typeCode', typeCode)
      .field('description', description)
      .attach(
        'file',
        gpx(60 + counter * 0.01, 30 + counter * 0.01),
        'track.gpx',
      );
    if (photo) builder.attach('photos', photo, 'photo.jpg');
    return builder;
  }

  function createPoint(
    token: string,
    typeCode: string,
    photo?: Buffer,
  ) {
    counter += 1;
    const builder = request(app.getHttpServer())
      .post('/api/geo/points')
      .set('Authorization', `Bearer ${token}`)
      .field('typeCode', typeCode)
      .field('description', 'Описание точки e2e')
      .attach(
        'file',
        pointKml(70 + counter * 0.01, 40 + counter * 0.01),
        'point.kml',
      );
    if (photo) builder.attach('photos', photo, 'photo.jpg');
    return builder;
  }

  function approveTrack(token: string, id: string) {
    return request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${token}`);
  }

  function proposePhoto(token: string, id: string, photo: Buffer) {
    return request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/photo-proposals`)
      .set('Authorization', `Bearer ${token}`)
      .attach('photo', photo, 'proposal.jpg');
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
    geoEvents = moduleFixture.get(GeoEventsService);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    await dataSource.query(
      `INSERT INTO users (id, display_name, gender)
       VALUES ($1, 'Админ e2e', 'm')
       ON CONFLICT (id) DO NOTHING`,
      [ADMIN_ID],
    );

    author = await login(`geo-step6-author-${Date.now()}@example.com`);
    other = await login(`geo-step6-other-${Date.now()}@example.com`);

    for (let i = 0; i < 3; i += 1) {
      const topographer = await login(
        `geo-step6-topographer-${i}-${Date.now()}@example.com`,
      );
      topographers.push(topographer);
      await dataSource.query(
        `INSERT INTO user_group_members (group_code, user_id)
         VALUES ('topographers', $1) ON CONFLICT DO NOTHING`,
        [topographer.id],
      );
    }

    // Первый топограф — женщина: системные строки должны писать «изменила».
    await dataSource.query(`UPDATE users SET gender = 'f' WHERE id = $1`, [
      topographers[0]!.id,
    ]);

    allUserIds.push(
      ADMIN_ID,
      author.id,
      other.id,
      ...topographers.map((item) => item.id),
    );

    const stamp = Date.now();
    const insertType = async (
      code: string,
      name: string,
      kind: 'line' | 'point',
      sortOrder: number,
    ): Promise<string> => {
      const inserted = await dataSource.query(
        `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
         VALUES ($1, $2, $3, 'route', '#b45309', $4)
         RETURNING id`,
        [code, name, kind, sortOrder],
      );
      typeIds.push(String(inserted[0].id));
      return code;
    };

    lineTypeA = await insertType(`e2e-step6-line-a-${stamp}`, 'Линия A', 'line', 996);
    lineTypeB = await insertType(`e2e-step6-line-b-${stamp}`, 'Линия B', 'line', 997);
    pointTypeA = await insertType(`e2e-step6-point-a-${stamp}`, 'Точка A', 'point', 998);
    pointTypeB = await insertType(`e2e-step6-point-b-${stamp}`, 'Точка B', 'point', 999);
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
        `DELETE FROM geo_author_dislikes
          WHERE author_user_id = ANY($1::uuid[])
             OR topographer_user_id = ANY($1::uuid[])`,
        [allUserIds],
      );
      await dataSource.query(
        `DELETE FROM project_history
          WHERE actor_user_id = ANY($1::uuid[])`,
        [allUserIds],
      );
      await dataSource.query(
        'DELETE FROM geo_objects WHERE author_user_id = ANY($1::uuid[])',
        [allUserIds],
      );
      // Тестовые принятые треки удалены прямым SQL — пересобираем граф,
      // чтобы рёбра не держали тестовые типы и не искажали данные стенда.
      await new TopologyService(dataSource).rebuild();
      await dataSource.query('DELETE FROM geo_types WHERE id = ANY($1::bigint[])', [
        typeIds,
      ]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
    }
    await app?.close();
  });

  it('топограф правит описание, тип и фото линии и точки без согласований', async () => {
    const created = await createTrack(author.token, lineTypeA, await makeJpeg());
    const id = String(created.body.id);
    createdIds.push(id);
    const oldPhoto = created.body.properties.photos[0] as string;

    await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${author.token}`)
      .field('description', 'Чужая правка')
      .expect(403);

    const topographer = topographers[0]!;
    const described = await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .field('description', 'Новое описание топографа')
      .expect(200);
    expect(described.body.properties.description).toBe(
      'Новое описание топографа',
    );

    // typeCode проверяется по коду: неизвестный код — 400, свой — 200.
    await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .field('typeCode', 'no-such-type-code')
      .expect(400);
    const retypedByCode = await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .field('typeCode', lineTypeB)
      .expect(200);
    expect(retypedByCode.body.properties.type.code).toBe(lineTypeB);

    const replaced = await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .attach('photo', await makeJpeg('#aa6633'), 'new.jpg')
      .expect(200);
    expect(replaced.body.properties.photos).toHaveLength(1);
    expect(replaced.body.properties.photos[0]).not.toBe(oldPhoto);
    const oldPhotoRows = await dataSource.query(
      'SELECT count(*)::int AS count FROM photos WHERE url = $1',
      [oldPhoto],
    );
    expect(oldPhotoRows[0].count).toBe(0);

    const removed = await request(app.getHttpServer())
      .patch(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .field('removePhoto', '1')
      .expect(200);
    expect(removed.body.properties.photos).toEqual([]);

    const messages = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .expect(200);
    const bodies = (messages.body.messages as Array<{ body: string }>).map(
      (message) => message.body,
    );
    expect(bodies).toContain('изменила описание');
    expect(bodies).toContain('изменила фото');

    // Точка — те же шестерёнки, тип меняется только на точечный.
    const point = await createPoint(author.token, pointTypeA, await makeJpeg());
    const pointId = String(point.body.id);
    createdIds.push(pointId);
    const pointEdited = await request(app.getHttpServer())
      .patch(`/api/geo/objects/${pointId}`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .field('description', 'Описание точки от топографа')
      .field('typeCode', pointTypeB)
      .expect(200);
    expect(pointEdited.body.properties.description).toBe(
      'Описание точки от топографа',
    );
    expect(pointEdited.body.properties.type.code).toBe(pointTypeB);
  });

  it('предложения фото: видимость, уведомления, выбор и отказ', async () => {
    const created = await createTrack(author.token, lineTypeA, await makeJpeg());
    const id = String(created.body.id);
    createdIds.push(id);
    await approveTrack(topographers[0]!.token, id).expect(200);

    const first = await proposePhoto(other.token, id, await makeJpeg('#228833')).expect(201);
    const firstMessage = first.body as {
      id: string;
      body: string;
      photoProposal: { id: string; photoUrl: string | null; canDecide: boolean };
    };
    expect(firstMessage.body).toBe('предложил новое фото');
    expect(firstMessage.photoProposal.photoUrl).toBeNull();
    expect(firstMessage.photoProposal.canDecide).toBe(false);

    const proposalCards = await dataSource.query(
      `SELECT recipient_user_id FROM notifications
        WHERE kind = 'geo_photo_proposal' AND geo_object_id = $1`,
      [id],
    );
    expect(proposalCards.length).toBe(3);

    const regularList = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${author.token}`)
      .expect(200);
    const regularProposal = (
      regularList.body.messages as Array<{
        id: string;
        photoProposal: { photoUrl: string | null; canDecide: boolean } | null;
      }>
    ).find((message) => message.id === firstMessage.id);
    expect(regularProposal?.photoProposal?.photoUrl).toBeNull();
    expect(regularProposal?.photoProposal?.canDecide).toBe(false);

    const topoList = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);
    const topoProposal = (
      topoList.body.messages as Array<{
        id: string;
        photoProposal: { photoUrl: string | null; canDecide: boolean } | null;
      }>
    ).find((message) => message.id === firstMessage.id);
    const proposedPhotoUrl = topoProposal?.photoProposal?.photoUrl as string;
    expect(proposedPhotoUrl).toMatch(/^\/api\/uploads\/photos\/.+\.webp$/);
    expect(topoProposal?.photoProposal?.canDecide).toBe(true);

    // Второе предложение: сообщение и предложение есть, нового комплекта нет.
    const second = await proposePhoto(author.token, id, await makeJpeg('#aa2288')).expect(201);
    const secondId = String(second.body.photoProposal.id);
    const cardsAfterSecond = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE kind = 'geo_photo_proposal' AND geo_object_id = $1`,
      [id],
    );
    expect(cardsAfterSecond[0].count).toBe(3);

    // Выбор: фото объекта заменено, сообщение — «заменил фото».
    const accepted = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/photo-proposals/${firstMessage.photoProposal.id}/accept`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);
    expect(accepted.body.properties.photos[0]).toBe(proposedPhotoUrl);
    const afterAccept = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);
    const acceptedMessage = (
      afterAccept.body.messages as Array<{ id: string; body: string }>
    ).find((message) => message.id === firstMessage.id);
    expect(acceptedMessage?.body).toBe('заменил фото');
    expect(
      (
        await dataSource.query(
          'SELECT count(*)::int AS count FROM geo_photo_proposals WHERE geo_object_id = $1',
          [id],
        )
      )[0].count,
    ).toBe(1);
    expect(
      (
        await dataSource.query(
          `SELECT count(*)::int AS count FROM notifications
            WHERE kind = 'geo_photo_proposal' AND geo_object_id = $1`,
          [id],
        )
      )[0].count,
    ).toBe(0);

    // Отказ: сообщение, предложение и фото удаляются.
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/photo-proposals/${secondId}/decline`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(204);
    const afterDecline = await request(app.getHttpServer())
      .get(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);
    expect(
      (afterDecline.body.messages as Array<{ id: string }>).some(
        (message) => message.id === String(second.body.id),
      ),
    ).toBe(false);
    expect(
      (
        await dataSource.query(
          'SELECT count(*)::int AS count FROM geo_photo_proposals WHERE geo_object_id = $1',
          [id],
        )
      )[0].count,
    ).toBe(0);

    // Точка тоже принимает предложение и заменяет фото.
    const point = await createPoint(author.token, pointTypeA);
    const pointId = String(point.body.id);
    createdIds.push(pointId);
    const pointProposal = await proposePhoto(other.token, pointId, await makeJpeg('#1177aa')).expect(201);
    const acceptedPoint = await request(app.getHttpServer())
      .post(
        `/api/geo/objects/${pointId}/photo-proposals/${pointProposal.body.photoProposal.id}/accept`,
      )
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .expect(200);
    expect(acceptedPoint.body.properties.photos).toHaveLength(1);
  });

  it('присутствие топографа подавляет уведомление о предложении фото', async () => {
    const created = await createTrack(author.token, lineTypeA, await makeJpeg());
    const id = String(created.body.id);
    createdIds.push(id);
    await approveTrack(topographers[0]!.token, id).expect(200);

    const topographer = topographers[1]!;
    const subscription = geoEvents
      .stream(`${id}:${topographer.id}`)
      .subscribe();
    try {
      await proposePhoto(other.token, id, await makeJpeg('#44aa44')).expect(201);
      const suppressed = await dataSource.query(
        `SELECT count(*)::int AS count FROM notifications
          WHERE kind = 'geo_photo_proposal' AND geo_object_id = $1`,
        [id],
      );
      expect(suppressed[0].count).toBe(0);
    } finally {
      subscription.unsubscribe();
    }

    await proposePhoto(other.token, id, await makeJpeg('#aa4444')).expect(201);
    const createdCards = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE kind = 'geo_photo_proposal' AND geo_object_id = $1`,
      [id],
    );
    expect(createdCards[0].count).toBeGreaterThan(0);
  });

  it('38 дизлайков: удаление непринятых объектов, запреты и уведомление админа', async () => {
    const banned = await login(`geo-step6-banned-${Date.now()}@example.com`);
    allUserIds.push(banned.id);
    const topographer = topographers[0]!;

    // 37 дизлайков уже накоплены в прошлых отклонениях.
    await dataSource.query(
      `INSERT INTO geo_author_dislikes
         (author_user_id, geo_object_id, topographer_user_id)
       SELECT $1, 9900000 + g, $2 FROM generate_series(1, 37) g`,
      [banned.id, topographer.id],
    );

    // «Адекватный» объект удаляется, но дизлайк не добавляет.
    const adequate = await createTrack(banned.token, lineTypeA);
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${String(adequate.body.id)}/reject`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .send({ verdict: 'adequate' })
      .expect(204);
    expect(
      (
        await dataSource.query(
          'SELECT count(*)::int AS count FROM geo_author_dislikes WHERE author_user_id = $1',
          [banned.id],
        )
      )[0].count,
    ).toBe(37);

    // Готовим до порога: непринятая линия-цель, непринятая точка и
    // утверждённая линия, которая должна остаться.
    const target = await createTrack(banned.token, lineTypeA);
    const pendingPoint = await createPoint(banned.token, pointTypeA);
    const approved = await createTrack(
      banned.token,
      lineTypeA,
      await makeJpeg(),
    );
    const approvedId = String(approved.body.id);
    await approveTrack(topographer.token, approvedId).expect(200);

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${String(target.body.id)}/reject`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .send({ verdict: 'scoundrel' })
      .expect(204);

    expect(
      (
        await dataSource.query(
          'SELECT count(*)::int AS count FROM geo_author_dislikes WHERE author_user_id = $1',
          [banned.id],
        )
      )[0].count,
    ).toBe(38);

    const remainingPending = await dataSource.query(
      `SELECT id::text AS id FROM geo_objects
        WHERE author_user_id = $1 AND approved_at IS NULL`,
      [banned.id],
    );
    expect(remainingPending).toEqual([]);
    const pendingPointRow = await dataSource.query(
      'SELECT id FROM geo_objects WHERE id = $1',
      [String(pendingPoint.body.id)],
    );
    expect(pendingPointRow).toHaveLength(0);
    const approvedRow = await dataSource.query(
      'SELECT id FROM geo_objects WHERE id = $1',
      [approvedId],
    );
    expect(approvedRow).toHaveLength(1);

    const adminCards = await dataSource.query(
      `SELECT recipient_user_id, body FROM notifications
        WHERE kind = 'geo_author_banned' AND recipient_user_id = $1
          AND subject_user_id = $2`,
      [ADMIN_ID, banned.id],
    );
    expect(adminCards).toHaveLength(1);
    expect(adminCards[0].body as string).toContain('38');

    const status = await request(app.getHttpServer())
      .get('/api/geo/status')
      .set('Authorization', `Bearer ${banned.token}`)
      .expect(200);
    expect(status.body).toEqual({ banned: true, dislikes: 38 });

    await createTrack(banned.token, lineTypeA).expect(403);
    await createPoint(banned.token, pointTypeA).expect(403);
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${approvedId}/messages`)
      .set('Authorization', `Bearer ${banned.token}`)
      .send({ body: 'Ещё сообщение' })
      .expect(403);
    await proposePhoto(banned.token, approvedId, await makeJpeg()).expect(403);

    // Без ответа о причине отклонение не принимается.
    const another = await createTrack(author.token, lineTypeA);
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${String(another.body.id)}/reject`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .expect(400);
  });
});

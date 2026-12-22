import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { GeoEventsService } from './../src/geo/geo-events.service';
import { GeoService } from './../src/geo/geo.service';
import { TopologyService } from './../src/topology/topology.service';

/**
 * «Тропы», шаг 5 (e2e на живой БД, 18.12.2026).
 *
 * Проверяем: утверждает любой топограф и снимает все уведомления
 * топографов; <!> ставит маркер в текст, топографу недоступен, на
 * утверждённом объекте зовёт троих и не дублируется; SSE-присутствие
 * топографа подавляет <!> и вход снимает его карточки; автор удаляет
 * непринятое, утверждённое — запросом трём топографам с заменой через
 * неделю; 38 км одобренных треков делает автора топографом один раз.
 */
describe('Тропы: шаг 5 — приёмка, SSE, <!>, удаление, 38 км (e2e)', () => {
  let app: NestExpressApplication;
  let moduleFixture: TestingModule;
  let dataSource: DataSource;
  let geoService: GeoService;
  let geoEvents: GeoEventsService;

  let authorId: string;
  let authorToken: string;
  let otherToken: string;
  const topographers: Array<{ id: string; token: string }> = [];
  const allUserIds: string[] = [];
  const createdIds: string[] = [];
  let lineTypeId: string;
  let lineTypeCode: string;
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

  function gpx(
    lat: number,
    lon: number,
    lat2 = lat + 0.01,
    lon2 = lon + 0.01,
  ): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>e2e</name><trkseg>
    <trkpt lat="${lat}" lon="${lon}"/>
    <trkpt lat="${lat2}" lon="${lon2}"/>
  </trkseg></trk>
</gpx>`;
  }

  let geometryCounter = 0;

  function createTrack(token: string, name: string, gpxBody?: string) {
    geometryCounter += 1;
    const body =
      gpxBody ??
      gpx(52.5 + geometryCounter * 0.001, 106.5 + geometryCounter * 0.001);
    return request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${token}`)
      .field('typeCode', lineTypeCode)
      .field('description', `Описание ${name}`)
      .attach('file', Buffer.from(body), 'track.gpx');
  }

  function approveByTopographer(token: string, id: string) {
    return request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/approve`)
      .set('Authorization', `Bearer ${token}`);
  }

  async function mismatchCards(id: string): Promise<
    Array<{ recipient_user_id: string; body: string; announce: string }>
  > {
    return dataSource.query(
      `SELECT recipient_user_id, body, announce
         FROM notifications
        WHERE kind = 'geo_track_mismatch' AND geo_object_id = $1
        ORDER BY recipient_user_id`,
      [id],
    );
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
    geoEvents = moduleFixture.get(GeoEventsService);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const author = await login(`geo-step5-author-${Date.now()}@example.com`);
    authorId = author.id;
    authorToken = author.token;
    // Женский род — проверяем согласование сообщения порога 38 км.
    await dataSource.query(`UPDATE users SET gender = 'f' WHERE id = $1`, [
      authorId,
    ]);

    const other = await login(`geo-step5-other-${Date.now()}@example.com`);
    otherToken = other.token;

    for (let i = 0; i < 4; i += 1) {
      const topographer = await login(
        `geo-step5-topographer-${i}-${Date.now()}@example.com`,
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
      other.id,
      ...topographers.map((item) => item.id),
    );

    lineTypeCode = `e2e-step5-line-${Date.now()}`;
    const insertedType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тропа e2e шаг 5', 'line', 'route', '#b45309', 998)
       RETURNING id`,
      [lineTypeCode],
    );
    lineTypeId = String(insertedType[0].id);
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
      await dataSource.query('DELETE FROM geo_objects WHERE type_id = $1', [
        lineTypeId,
      ]);
      // Тестовые принятые треки удалены прямым SQL — пересобираем граф,
      // чтобы рёбра не держали тестовый тип и не искажали данные стенда.
      await new TopologyService(dataSource).rebuild();
      await dataSource.query('DELETE FROM geo_types WHERE id = $1', [
        lineTypeId,
      ]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
    }
    await app?.close();
  });

  it('утверждает любой топограф; карточки приёмки и внимания снимаются', async () => {
    const created = await createTrack(authorToken, 'любой топограф');
    const id = String(created.body.id);
    createdIds.push(id);

    const assignees = created.body.properties.review.assignees as Array<{
      id: string;
    }>;
    const notAssigned = topographers.find(
      (item) => !assignees.some((assignee) => assignee.id === item.id),
    )!;

    // Автор с открытой карточкой получает кадр `object` — по нему
    // пропадает «Редактировать» и закрывается форма правки.
    const objectEvents: Array<{ kind: string }> = [];
    const objectSubscription = geoEvents
      .stream(`${id}:${authorId}`)
      .subscribe((event) => objectEvents.push(event));

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/attention`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);

    const before = await dataSource.query(
      `SELECT kind, count(*)::int AS count
         FROM notifications
        WHERE geo_object_id = $1
        GROUP BY kind`,
      [id],
    );
    expect(
      before.find((row: { kind: string }) => row.kind === 'geo_track_attention')
        ?.count,
    ).toBe(3);

    const approved = await approveByTopographer(notAssigned.token, id);
    expect(approved.status).toBe(200);
    expect(approved.body.properties.review.approvedBy.id).toBe(notAssigned.id);

    const after = await dataSource.query(
      `SELECT kind, count(*)::int AS count
         FROM notifications
        WHERE geo_object_id = $1
        GROUP BY kind ORDER BY kind`,
      [id],
    );
    const kinds = after.map((row: { kind: string }) => row.kind);
    expect(kinds).not.toContain('geo_track_review');
    expect(kinds).not.toContain('geo_track_attention');
    expect(kinds).toContain('geo_track_approved');
    expect(objectEvents.some((event) => event.kind === 'object')).toBe(true);
    objectSubscription.unsubscribe();
  });

  it('флаг <!>: маркер в тексте, недоступен топографу, карточки только на утверждённом', async () => {
    const pending = await createTrack(authorToken, '<!> до приёмки');
    const pendingId = String(pending.body.id);
    createdIds.push(pendingId);

    const flaggedPending = await request(app.getHttpServer())
      .post(`/api/geo/objects/${pendingId}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Дорога размыта', flagged: true })
      .expect(201);
    expect(flaggedPending.body.body).toBe('<!> Дорога размыта');
    expect(await mismatchCards(pendingId)).toHaveLength(0);

    const created = await createTrack(authorToken, '<!> после приёмки');
    const id = String(created.body.id);
    createdIds.push(id);
    await approveByTopographer(topographers[0]!.token, id).expect(200);

    const first = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Мост снесло', flagged: true })
      .expect(201);
    expect(first.body.body).toBe('<!> Мост снесло');

    const cards = await mismatchCards(id);
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => card.recipient_user_id)).not.toContain(authorId);
    for (const card of cards) {
      expect(card.body).toContain('Мост снесло');
      expect(card.announce).toContain('Мост снесло');
    }

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Второе сообщение', flagged: true })
      .expect(201);
    const repeated = await mismatchCards(id);
    expect(repeated).toHaveLength(3);
    expect(repeated).toEqual(cards);

    // «ОК» карточку «несоответствие» не закрывает: её снимает открытие
    // объекта топографом, а не пометка о прочтении.
    const mismatchCard = (
      await dataSource.query(
        `SELECT id, recipient_user_id
           FROM notifications
          WHERE kind = 'geo_track_mismatch' AND geo_object_id = $1
          ORDER BY recipient_user_id
          LIMIT 1`,
        [id],
      )
    )[0] as { id: string; recipient_user_id: string };
    const mismatchOwner = topographers.find(
      (item) => item.id === mismatchCard.recipient_user_id,
    )!;
    await request(app.getHttpServer())
      .post(`/api/notifications/${mismatchCard.id}/close`)
      .set('Authorization', `Bearer ${mismatchOwner.token}`)
      .expect(400);

    const denied = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${topographers[0]!.token}`)
      .send({ body: 'Не мой флаг', flagged: true })
      .expect(403);
    expect(denied.body.message).toContain('Топографам');
  });

  it('SSE: присутствие топографа подавляет <!>, вход снимает карточки; чат живой', async () => {
    const created = await createTrack(authorToken, 'SSE-объект');
    const id = String(created.body.id);
    createdIds.push(id);
    await approveByTopographer(topographers[0]!.token, id).expect(200);

    const viewer = topographers[1]!;
    const events: Array<{ kind: string; message?: { body: string } }> = [];
    const chatSubscription = geoEvents
      .stream(`${id}:${viewer.id}`)
      .subscribe((event) => events.push(event));

    const suppressed = await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Пока топограф смотрит', flagged: true })
      .expect(201);
    expect(suppressed.body.body).toBe('<!> Пока топограф смотрит');
    expect(await mismatchCards(id)).toHaveLength(0);
    expect(events.some((event) => event.kind === 'message')).toBe(true);
    expect(events.at(-1)?.message?.body).toBe('<!> Пока топограф смотрит');

    chatSubscription.unsubscribe();

    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/messages`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ body: 'Уже без смотрящего', flagged: true })
      .expect(201);
    expect(await mismatchCards(id)).toHaveLength(3);

    await geoService.enterObject(topographers[2]!.id, id);
    expect(await mismatchCards(id)).toHaveLength(0);

    // «Просит обратить внимание» снимается у всех получателей, когда
    // любой топограф открывает объект: замечание прочитано.
    await request(app.getHttpServer())
      .post(`/api/geo/objects/${id}/attention`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    const attentionBefore = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_attention'`,
      [id],
    );
    expect(attentionBefore[0].count).toBe(3);
    await geoService.enterObject(topographers[2]!.id, id);
    const attentionAfter = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_attention'`,
      [id],
    );
    expect(attentionAfter[0].count).toBe(0);

    // На непринятом объекте вход топографа карточки приёмки не снимает.
    const pending = await createTrack(authorToken, 'SSE-непринятый');
    const pendingId = String(pending.body.id);
    createdIds.push(pendingId);
    const pendingReview = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_review'`,
      [pendingId],
    );
    expect(pendingReview[0].count).toBe(3);
    await geoService.enterObject(topographers[0]!.id, pendingId);
    const afterEnter = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_review'`,
      [pendingId],
    );
    expect(afterEnter[0].count).toBe(3);
  });

  it('удаление: автор снимает непринятое, утверждённое — запрос трём и замена круга', async () => {
    const pending = await createTrack(authorToken, 'автор удаляет');
    const pendingId = String(pending.body.id);
    createdIds.push(pendingId);

    await request(app.getHttpServer())
      .delete(`/api/geo/objects/${pendingId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/geo/objects/${pendingId}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(204);
    await request(app.getHttpServer())
      .get(`/api/geo/objects/${pendingId}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(404);

    const created = await createTrack(authorToken, 'утверждённый на удаление');
    const id = String(created.body.id);
    createdIds.push(id);
    await approveByTopographer(topographers[0]!.token, id).expect(200);

    await request(app.getHttpServer())
      .delete(`/api/geo/objects/${id}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(409);

    const requester = topographers[1]!;
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/delete-request`)
      .set('Authorization', `Bearer ${requester.token}`)
      .expect(204);

    let assignments = await dataSource.query(
      `SELECT a.user_id, a.round
         FROM geo_delete_request_assignments a
         JOIN geo_delete_requests r ON r.id = a.request_id
        WHERE r.geo_object_id = $1 AND r.status = 'pending'`,
      [id],
    );
    expect(assignments).toHaveLength(3);
    const firstRound = (assignments as Array<{ user_id: string }>).map(
      (row) => row.user_id,
    );
    expect(firstRound).not.toContain(requester.id);

    await dataSource.query(
      `UPDATE geo_delete_requests
          SET due_at = now() - interval '1 day'
        WHERE geo_object_id = $1 AND status = 'pending'`,
      [id],
    );
    await geoService.expireDueDeletionRequests();

    const pendingRequest = await dataSource.query(
      `SELECT status, round FROM geo_delete_requests
        WHERE geo_object_id = $1 AND status = 'pending'`,
      [id],
    );
    expect(pendingRequest[0]).toEqual({ status: 'pending', round: 2 });

    assignments = await dataSource.query(
      `SELECT a.user_id, a.round
         FROM geo_delete_request_assignments a
         JOIN geo_delete_requests r ON r.id = a.request_id
        WHERE r.geo_object_id = $1 AND r.status = 'pending'
        ORDER BY a.round`,
      [id],
    );
    expect(assignments).toHaveLength(6);
    const secondRound = (
      assignments as Array<{ user_id: string; round: number }>
    )
      .filter((row) => row.round === 2)
      .map((row) => row.user_id);
    expect(secondRound).toHaveLength(3);
    expect(secondRound).not.toContain(requester.id);

    const cards = await dataSource.query(
      `SELECT count(*)::int AS count FROM notifications
        WHERE geo_object_id = $1 AND kind = 'geo_track_delete_request'`,
      [id],
    );
    expect(cards[0].count).toBe(3);

    const confirmer = topographers.find((item) =>
      secondRound.includes(item.id),
    )!;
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
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(404);
  });

  it('отклонение трека шлёт SSE removed, в том числе отвергнувшему топографу', async () => {
    const created = await createTrack(authorToken, 'отклонение по SSE');
    const id = String(created.body.id);
    createdIds.push(id);

    // Смотрим поток так же, как открытая карточка у самого отвергающего:
    // после отклонения объект должен уйти у него с экрана без перезагрузки.
    const topographer = topographers[0]!;
    const events: Array<{ kind: string }> = [];
    const subscription = geoEvents
      .stream(`${id}:${topographer.id}`)
      .subscribe((event) => events.push(event));

    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${id}/reject`)
      .set('Authorization', `Bearer ${topographer.token}`)
      .send({ verdict: 'adequate' })
      .expect(204);

    expect(events.some((event) => event.kind === 'removed')).toBe(true);
    expect(events.some((event) => event.kind === 'object')).toBe(false);
    subscription.unsubscribe();
  });

  it('38 км одобренных треков делает автора топографом с сообщением по полу один раз', async () => {
    const first = await createTrack(
      authorToken,
      'длинный трек 1',
      gpx(52, 104, 52, 104.8),
    );
    const firstId = String(first.body.id);
    createdIds.push(firstId);

    await approveByTopographer(topographers[0]!.token, firstId).expect(200);

    const groups = await dataSource.query(
      `SELECT 1 FROM user_group_members
        WHERE group_code = 'topographers' AND user_id = $1`,
      [authorId],
    );
    expect(groups).toHaveLength(1);

    const promoted = await dataSource.query(
      `SELECT body FROM notifications
        WHERE recipient_user_id = $1
          AND kind = 'geo_topographer_promoted'`,
      [authorId],
    );
    expect(promoted).toHaveLength(1);
    expect(promoted[0].body).toBe(
      'А ты оказалась достаточно адекватной. Теперь мы будем обращаться к тебе для проверки других троповедов. Спасибо за работу.',
    );

    const second = await createTrack(
      authorToken,
      'длинный трек 2',
      gpx(53, 105, 53, 105.1),
    );
    const secondId = String(second.body.id);
    createdIds.push(secondId);
    await approveByTopographer(topographers[1]!.token, secondId).expect(200);

    const promotedAgain = await dataSource.query(
      `SELECT body FROM notifications
        WHERE recipient_user_id = $1
          AND kind = 'geo_topographer_promoted'`,
      [authorId],
    );
    expect(promotedAgain).toHaveLength(1);
    const members = await dataSource.query(
      `SELECT 1 FROM user_group_members
        WHERE group_code = 'topographers' AND user_id = $1`,
      [authorId],
    );
    expect(members).toHaveLength(1);
  });
});

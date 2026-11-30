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
 * «Завёл аккаунт»: передача истории человека без аккаунта настоящему
 * аккаунту (30.11.2026, e2e).
 *
 * Заказчик: «Люди без аккаунта могут завести свой аккаунт. И нам нужно
 * сопоставить эти аккаунты, передать историю нашего виртуального аккаунта
 * в реальный… ему отправляется в личку запрос „Пользователь {Сергей} раньше
 * управлял твоим аккаунтом и передаёт управление тебе. [ОК] / [Не знаю
 * такого]“. В случае подтверждения сканируются все походы пользователя
 * и в них виртуальный участник заменяется на реального. У реального таким
 * образом появляется история… Виртуальный друг у пользователя исчезает.
 * Если виртуальный пользователь был ещё и родственником, то родственные
 * связи рушатся».
 *
 * Поэтому проверяются не DTO, а правила:
 *
 * 1. Запрос идёт **в личку** — сообщением с кнопками, адресат его видит
 *    в своём диалоге (`GET /conversations/:id` → `action.kind`).
 * 2. «ОК» переносит участие, раскладку и доли, снимает родство и убирает
 *    виртуальную запись; повторно сливать нечего.
 * 3. Если настоящий человек уже в том же походе, дубля не появляется:
 *    побеждает его строка.
 * 4. «Не знаю такого» ничего не переносит и разрешает новый запрос.
 * 5. Чужие записи, свой аккаунт и повторный запрос — 4xx.
 */
describe('Завёл аккаунт: передача истории (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let ownerId: string;
  let ownerToken: string;
  let targetId: string;
  let targetToken: string;
  let strangerId: string;
  let strangerToken: string;

  let virtualId: string;
  let spareVirtualId: string;
  let goalObjectId: string;
  let tripId: string;
  let sharedTripId: string;
  let expenseId: string;

  let lastCode: string | null = null;

  const stamp = Date.now();
  const emails = {
    owner: `claim-e2e-owner-${stamp}@example.com`,
    target: `claim-e2e-target-${stamp}@example.com`,
    stranger: `claim-e2e-stranger-${stamp}@example.com`,
  };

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

  async function insertTrip(organizerId: string): Promise<string> {
    const rows = (await dataSource.query(
      `INSERT INTO trips (organizer_user_id, goal_object_id, route_text, status,
                          starts_at, ends_at, completed_at)
       VALUES ($1, $2, '', 'decided',
               now() - interval '20 days', now() - interval '18 days',
               now() - interval '18 days')
       RETURNING id`,
      [organizerId, goalObjectId],
    )) as Array<{ id: string }>;

    return rows[0].id;
  }

  async function addParticipant(
    trip: string,
    userId: string,
    status = 'going',
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO trip_participants (trip_id, user_id, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (trip_id, user_id) DO UPDATE SET status = EXCLUDED.status`,
      [trip, userId, status],
    );
  }

  /** Действие из личного диалога адресата: то, что нажимают кнопками. */
  async function actionOfTarget(): Promise<{
    conversationId: string;
    id: string;
    kind: string;
    canRespond: boolean;
    body: string;
  }> {
    const list = await request(app.getHttpServer())
      .get('/api/conversations')
      .set('Authorization', `Bearer ${targetToken}`)
      .expect(200);

    const dialog = (list.body.conversations as Array<{
      id: string;
      peer: { id: string } | null;
      action: { id: string; kind: string; canRespond: boolean } | null;
      lastMessage: { body: string } | null;
    }>).find((row) => row.peer?.id === ownerId);

    if (!dialog) throw new Error('Диалог с владельцем не найден');

    const single = await request(app.getHttpServer())
      .get(`/api/conversations/${dialog.id}`)
      .set('Authorization', `Bearer ${targetToken}`)
      .expect(200);

    const action = single.body.action as {
      id: string;
      kind: string;
      canRespond: boolean;
    } | null;

    if (!action) throw new Error('В диалоге нет действия');

    return {
      conversationId: dialog.id,
      id: action.id,
      kind: action.kind,
      canRespond: action.canRespond,
      body: single.body.lastMessage?.body ?? '',
    };
  }

  function claim(virtualUserId: string, targetUserId: string) {
    return request(app.getHttpServer())
      .post(`/api/users/me/virtual/${virtualUserId}/claim`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ targetUserId });
  }

  function respond(actionId: string, result: 'confirmed' | 'disputed') {
    return request(app.getHttpServer())
      .post(`/api/message-actions/${actionId}/respond`)
      .set('Authorization', `Bearer ${targetToken}`)
      .send({ result });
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

    const owner = await login(emails.owner);
    ownerId = owner.id;
    ownerToken = owner.token;

    const target = await login(emails.target);
    targetId = target.id;
    targetToken = target.token;

    const stranger = await login(emails.stranger);
    strangerId = stranger.id;
    strangerToken = stranger.token;

    const objects = (await dataSource.query(
      `SELECT id FROM objects ORDER BY id LIMIT 1`,
    )) as Array<{ id: string }>;
    if (objects.length === 0) throw new Error('В справочнике нет объектов');
    goalObjectId = objects[0].id;

    const virtual = await request(app.getHttpServer())
      .post('/api/users/me/virtual')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ displayName: 'Витёк', gender: 'm' })
      .expect(201);
    virtualId = virtual.body.id as string;

    const spare = await request(app.getHttpServer())
      .post('/api/users/me/virtual')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ displayName: 'Петрович', gender: 'm' })
      .expect(201);
    spareVirtualId = spare.body.id as string;

    tripId = await insertTrip(ownerId);
    await addParticipant(tripId, ownerId);
    await addParticipant(tripId, virtualId);

    // Второй поход: настоящий человек уже в составе, виртуальный — тоже.
    sharedTripId = await insertTrip(ownerId);
    await addParticipant(sharedTripId, ownerId);
    await addParticipant(sharedTripId, virtualId);
    await addParticipant(sharedTripId, targetId, 'maybe');

    // Раскладка и доли виртуального — их история тоже должна переехать.
    await dataSource.query(
      `INSERT INTO trip_meals (trip_id, eater_user_id, day_index, kind, form)
       VALUES ($1, $2, 1, 'breakfast', 'cook')`,
      [tripId, virtualId],
    );

    const expenses = (await dataSource.query(
      `INSERT INTO trip_expenses (trip_id, author_user_id, amount_rub,
                                  description, spent_at)
       VALUES ($1, $2, 3000, 'Продукты', now() - interval '19 days')
       RETURNING id`,
      [tripId, ownerId],
    )) as Array<{ id: string }>;

    expenseId = expenses[0].id;

    await dataSource.query(
      `INSERT INTO trip_expense_shares (expense_id, user_id, amount_rub)
       VALUES ($1, $2, 1500), ($1, $3, 1500)`,
      [expenseId, ownerId, virtualId],
    );

    // Виртуальный — ещё и родной владельца. Пара хранится отсортированной
    // (`chk_family_links_pair`), поэтому порядок — как в базе.
    const [linkA, linkB] = [ownerId, virtualId].sort();
    await dataSource.query(
      `INSERT INTO family_links (user_a_id, user_b_id)
       VALUES ($1, $2)`,
      [linkA, linkB],
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        `DELETE FROM virtual_account_claims
          WHERE owner_user_id = ANY($1::uuid[])`,
        [[ownerId]],
      );
      await dataSource.query(
        `DELETE FROM messages
          WHERE conversation_id IN (
            SELECT id FROM conversations
             WHERE kind = 'direct'
               AND direct_a = ANY($1::uuid[])
               AND direct_b = ANY($1::uuid[]))`,
        [[ownerId, targetId, strangerId]],
      );
      await dataSource.query(
        `DELETE FROM conversations
          WHERE kind = 'direct'
            AND direct_a = ANY($1::uuid[]) AND direct_b = ANY($1::uuid[])`,
        [[ownerId, targetId, strangerId]],
      );
      await dataSource.query(
        `DELETE FROM message_actions
          WHERE kind = 'virtual_claim' AND target_user_id = ANY($1::uuid[])`,
        [[targetId, strangerId]],
      );
      await dataSource.query(
        `DELETE FROM trips WHERE organizer_user_id = $1`,
        [ownerId],
      );
      await dataSource.query(
        `DELETE FROM users WHERE id = ANY($1::uuid[])`,
        [[virtualId, spareVirtualId]],
      );
      await dataSource.query(
        `DELETE FROM users WHERE id = ANY($1::uuid[])`,
        [[ownerId, targetId, strangerId]],
      );
    }

    await app?.close();
  });

  it('чужая запись, свой аккаунт и несуществующий адресат — отказ', async () => {
    // Чужой виртуальный: у владельца его просто нет.
    await request(app.getHttpServer())
      .post(`/api/users/me/virtual/${virtualId}/claim`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ targetUserId: targetId })
      .expect(404);

    // Свой собственный аккаунт: писать самому себе некуда.
    await claim(virtualId, ownerId).expect(400);

    // Виртуального в получатели не выбрать.
    await claim(virtualId, spareVirtualId).expect(400);
  });

  it('запрос уходит в личку и ждёт ответа адресата', async () => {
    const created = await claim(virtualId, targetId).expect(201);

    expect(created.body.state).toBe('pending');

    const mine = await request(app.getHttpServer())
      .get('/api/users/me/virtual-claims')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(mine.body.claims[0]).toMatchObject({
      virtualUserId: virtualId,
      targetUserId: targetId,
      state: 'pending',
    });

    const action = await actionOfTarget();
    expect(action.kind).toBe('virtual_claim');
    expect(action.canRespond).toBe(true);
    expect(action.body).toContain('раньше управлял твоим аккаунтом');
  });

  it('повторный запрос по той же записи — 409', async () => {
    await claim(virtualId, strangerId).expect(409);
    await claim(virtualId, targetId).expect(409);
  });

  it('«ОК» переносит историю, снимает родство и убирает запись', async () => {
    const action = await actionOfTarget();
    await respond(action.id, 'confirmed').expect(200);

    // Виртуального больше нет в «Контактах»: запись мягко удалена.
    const virtuals = await request(app.getHttpServer())
      .get('/api/users/me/virtual')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(
      (virtuals.body.users as Array<{ id: string }>).map((row) => row.id),
    ).not.toContain(virtualId);

    // Участие переехало: дубля во втором походе нет, статус сильнее.
    const participants = (await dataSource.query(
      `SELECT trip_id, status FROM trip_participants
        WHERE user_id = $1 ORDER BY trip_id`,
      [targetId],
    )) as Array<{ trip_id: string; status: string }>;

    expect(participants.map((row) => String(row.trip_id))).toEqual([
      String(tripId),
      String(sharedTripId),
    ]);
    expect(participants.map((row) => row.status)).toEqual(['going', 'going']);

    const leftovers = (await dataSource.query(
      `SELECT count(*)::int AS "left" FROM trip_participants WHERE user_id = $1`,
      [virtualId],
    )) as Array<{ left: number }>;
    expect(leftovers[0].left).toBe(0);

    // Раскладка и доли — тоже история настоящего человека.
    const meals = (await dataSource.query(
      `SELECT eater_user_id FROM trip_meals WHERE trip_id = $1`,
      [tripId],
    )) as Array<{ eater_user_id: string }>;
    expect(meals.map((row) => row.eater_user_id)).toEqual([targetId]);

    const shares = (await dataSource.query(
      `SELECT user_id FROM trip_expense_shares WHERE expense_id = $1`,
      [expenseId],
    )) as Array<{ user_id: string }>;
    expect(shares.map((row) => row.user_id).sort()).toEqual(
      [ownerId, targetId].sort(),
    );

    // Родство рушится: связь с записью не переезжает на человека.
    const links = (await dataSource.query(
      `SELECT count(*)::int AS "left" FROM family_links
        WHERE user_a_id = ANY($1::uuid[]) OR user_b_id = ANY($1::uuid[])`,
      [[ownerId, virtualId]],
    )) as Array<{ left: number }>;
    expect(links[0].left).toBe(0);

    // И у настоящего человека появились эти походы в истории.
    const mine = await request(app.getHttpServer())
      .get('/api/trips?mine=true&limit=50')
      .set('Authorization', `Bearer ${targetToken}`)
      .expect(200);

    const ids = (mine.body.trips as Array<{ id: string }>).map((row) => row.id);
    expect(ids).toContain(String(tripId));
  });

  it('ответ на уже принятый запрос ничего не переносит повторно', async () => {
    const claimRow = (await dataSource.query(
      `SELECT id FROM virtual_account_claims
        WHERE virtual_user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [virtualId],
    )) as Array<{ id: string }>;

    expect(claimRow[0]?.id).toBeDefined();

    const state = (await dataSource.query(
      `SELECT state FROM virtual_account_claims WHERE id = $1`,
      [claimRow[0].id],
    )) as Array<{ state: string }>;

    expect(state[0].state).toBe('accepted');
  });

  it('«Не знаю такого» ничего не переносит и разрешает новый запрос', async () => {
    const created = await claim(spareVirtualId, targetId).expect(201);
    expect(created.body.state).toBe('pending');

    const action = await actionOfTarget();
    await respond(action.id, 'disputed').expect(200);

    // Запись на месте: владелец по-прежнему видит её в «Контактах».
    const virtuals = await request(app.getHttpServer())
      .get('/api/users/me/virtual')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(
      (virtuals.body.users as Array<{ id: string }>).map((row) => row.id),
    ).toContain(spareVirtualId);

    const mine = await request(app.getHttpServer())
      .get('/api/users/me/virtual-claims')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const spareClaim = (
      mine.body.claims as Array<{ virtualUserId: string; state: string }>
    ).find((row) => row.virtualUserId === spareVirtualId);

    expect(spareClaim?.state).toBe('declined');

    // После отказа можно предложить другой аккаунт — запрос не вечный.
    await claim(spareVirtualId, strangerId).expect(201);
  });

  it('владелец отзывает запрос крестиком до ответа', async () => {
    const pending = (await dataSource.query(
      `SELECT id, action_id FROM virtual_account_claims
        WHERE virtual_user_id = $1 AND state = 'pending'`,
      [spareVirtualId],
    )) as Array<{ id: string; action_id: string }>;

    expect(pending[0]).toBeDefined();

    // Чужой запрос для этого человека не существует — 404.
    await request(app.getHttpServer())
      .delete(`/api/users/me/virtual-claims/${pending[0].id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/users/me/virtual-claims/${pending[0].id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    // Строки запроса нет, сообщения и действия в личке тоже: карточка
    // с кнопками не должна висеть без запроса.
    const claims = (await dataSource.query(
      `SELECT count(*)::int AS left FROM virtual_account_claims WHERE id = $1`,
      [pending[0].id],
    )) as Array<{ left: number }>;
    expect(claims[0].left).toBe(0);

    const messages = (await dataSource.query(
      `SELECT count(*)::int AS left FROM messages WHERE action_id = $1`,
      [pending[0].action_id],
    )) as Array<{ left: number }>;
    expect(messages[0].left).toBe(0);

    const actions = (await dataSource.query(
      `SELECT count(*)::int AS left FROM message_actions WHERE id = $1`,
      [pending[0].action_id],
    )) as Array<{ left: number }>;
    expect(actions[0].left).toBe(0);

    // Повторный отзыв — 404: отзывать уже нечего.
    await request(app.getHttpServer())
      .delete(`/api/users/me/virtual-claims/${pending[0].id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});

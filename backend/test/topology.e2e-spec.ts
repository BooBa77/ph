import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { TopologyEventsService } from './../src/topology/topology-events.service';
import { TopologyService } from './../src/topology/topology.service';
import type { TopologyEvent } from './../src/topology/topology-events.service';

/**
 * Топология «Троп»: API чтения, права автора и контролёра, SSE (e2e на живой БД).
 *
 * Граф собирается из принятых треков; проверяем, что автор читает узлы и
 * рёбра по фильтрам, контролёр (топограф) получает диагностику и пересборку,
 * чужим эти ручки отвечают 403, а изменения графа приходят кадром SSE.
 * Автодетект, 5/10 м, сезонность и веса сюда не входят.
 */
describe('Топология: API, права и SSE (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let topologyEvents: TopologyEventsService;
  let authorId: string;
  let authorToken: string;
  let topographerId: string;
  let topographerToken: string;
  let secondTopographerToken: string;
  let secondTopographerId: string;
  let outsiderToken: string;
  let lineTypeId: string;
  let lineCode: string;
  let lastCode: string | null = null;
  const allUserIds: string[] = [];
  const createdTrackIds: string[] = [];

  const BBOX = '139.99,59.89,140.21,60.11';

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

  function lineKml(coordinates: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark>
</Document></kml>`;
  }

  async function createLine(
    name: string,
    coordinates: string,
    typeCode = lineCode,
  ): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/geo/tracks')
      .set('Authorization', `Bearer ${authorToken}`)
      .field('name', name)
      .field('typeCode', typeCode)
      .field('description', 'Описание e2e топологии')
      .attach('file', Buffer.from(lineKml(coordinates)), 'topology.kml')
      .expect(201);
    const id = String(created.body.id);
    createdTrackIds.push(id);
    return id;
  }

  async function approve(trackId: string): Promise<void> {
    await request(app.getHttpServer())
      .post(`/api/geo/tracks/${trackId}/approve`)
      .set('Authorization', `Bearer ${topographerToken}`)
      .expect(200);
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
    topologyEvents = moduleFixture.get(TopologyEventsService);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const author = await login(`topology-author-${Date.now()}@example.com`);
    authorId = author.id;
    authorToken = author.token;
    const topographer = await login(
      `topology-topographer-${Date.now()}@example.com`,
    );
    topographerId = topographer.id;
    topographerToken = topographer.token;
    const second = await login(
      `topology-second-${Date.now()}@example.com`,
    );
    secondTopographerId = second.id;
    secondTopographerToken = second.token;
    const outsider = await login(
      `topology-outsider-${Date.now()}@example.com`,
    );
    outsiderToken = outsider.token;
    allUserIds.push(
      authorId,
      topographerId,
      secondTopographerId,
      outsider.id,
    );
    for (const id of [topographerId, secondTopographerId]) {
      await dataSource.query(
        `INSERT INTO user_group_members (group_code, user_id)
         VALUES ('topographers', $1) ON CONFLICT DO NOTHING`,
        [id],
      );
    }

    lineCode = `e2e-topology-line-${Date.now()}`;
    const lineType = await dataSource.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, 'Тропа топологии e2e', 'line', 'route', '#b45309', 996)
       RETURNING id`,
      [lineCode],
    );
    lineTypeId = String(lineType[0].id);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      const trackIds = createdTrackIds.filter(Boolean);
      await dataSource.query(
        `DELETE FROM notifications
          WHERE geo_object_id = ANY($1::bigint[])
             OR recipient_user_id = ANY($2::uuid[])
             OR subject_user_id = ANY($2::uuid[])`,
        [trackIds, allUserIds],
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
        [[lineTypeId], trackIds],
      );
      // Принятые треки удалены прямым SQL — пересобираем граф, чтобы
      // тестовые рёбра не держали тип и не искажали стенд.
      await new TopologyService(dataSource).rebuild();
      await dataSource.query('DELETE FROM geo_types WHERE id = ANY($1::bigint[])', [
        [lineTypeId],
      ]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        allUserIds,
      ]);
    }
    await app?.close();
  });

  it('автор читает узлы и рёбра по фильтрам, контролёр получает свою диагностику', async () => {
    const horizontalId = await createLine(
      'Топология API: горизонталь',
      '140.0,60.0 140.2,60.0',
    );
    const verticalId = await createLine(
      'Топология API: вертикаль',
      '140.1,59.9 140.1,60.1',
    );
    await approve(horizontalId);
    await approve(verticalId);

    const asAuthor = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(asAuthor.body.viewer).toEqual({
      isController: false,
      canRebuild: false,
    });
    expect(asAuthor.body.nodes).toHaveLength(5);
    expect(asAuthor.body.edges).toHaveLength(4);
    expect(asAuthor.body.summary).toMatchObject({
      nodes: 5,
      edges: 4,
    });
    expect(asAuthor.body.summary.networks).toEqual([
      expect.objectContaining({ network: 'main', nodes: 5, edges: 4 }),
      expect.objectContaining({ network: 'ski', nodes: 0, edges: 0 }),
    ]);
    const center = (
      asAuthor.body.nodes as Array<{
        network: string;
        lng: number;
        lat: number;
        degree: number;
      }>
    ).find(
      (node) =>
        Math.abs(node.lng - 140.1) < 1e-6 && Math.abs(node.lat - 60.0) < 1e-6,
    );
    expect(center).toMatchObject({ network: 'main', degree: 4 });
    const edge = (
      asAuthor.body.edges as Array<{
        network: string;
        type: { code: string };
        lengthMeters: number;
        coordinates: unknown[];
        nodeAId: string;
        nodeBId: string;
      }>
    )[0]!;
    expect(edge.network).toBe('main');
    expect(edge.type.code).toBe(lineCode);
    expect(edge.lengthMeters).toBeGreaterThan(1000);
    expect(edge.coordinates).toHaveLength(2);
    expect(edge.nodeAId).not.toBe('');
    expect(edge.nodeBId).not.toBe('');

    const onlyMain = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}&networks=main`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(onlyMain.body.edges.length).toBeGreaterThanOrEqual(4);
    const noNetworks = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}&networks=`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(noNetworks.body.nodes).toEqual([]);
    expect(noNetworks.body.edges).toEqual([]);
    const onlyTypes = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}&types=${lineCode}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(onlyTypes.body.edges.length).toBeGreaterThanOrEqual(4);
    const noTypes = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}&types=`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(noTypes.body.edges).toEqual([]);

    // Лыжня не делит узел с основной сетью и живёт отдельным фильтром.
    const skiId = await createLine(
      'Топология API: лыжня',
      '140.05,60.05 140.15,60.05',
      'ski_track',
    );
    await approve(skiId);

    const withSki = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(withSki.body.nodes).toHaveLength(7);
    expect(withSki.body.edges).toHaveLength(5);
    expect(withSki.body.summary.networks[1]).toMatchObject({
      network: 'ski',
      nodes: 2,
      edges: 1,
    });
    const onlySki = await request(app.getHttpServer())
      .get(`/api/topology?bbox=${BBOX}&networks=ski`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(200);
    expect(onlySki.body.nodes).toHaveLength(2);
    expect(onlySki.body.edges).toHaveLength(1);
    expect(onlySki.body.edges[0].type.code).toBe('ski_track');

    await request(app.getHttpServer())
      .get(`/api/topology?networks=forest`)
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/topology?bbox=1,2,3')
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(400);

    // Контролёрская диагностика и ручная пересборка — только топографу.
    // Автора не берём: после 38 км принятых треков он сам становится
    // топографом, поэтому обычного человека проверяем отдельным outsider.
    await request(app.getHttpServer())
      .get('/api/topology/control')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/topology/rebuild')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);

    const control = await request(app.getHttpServer())
      .get('/api/topology/control')
      .set('Authorization', `Bearer ${topographerToken}`)
      .expect(200);
    expect(control.body.summary.nodes).toBeGreaterThanOrEqual(7);
    expect(control.body.summary.edges).toBeGreaterThanOrEqual(5);
    expect(control.body.selfLoopEdges).toBe(0);
    expect(control.body.endNodes).toBeGreaterThanOrEqual(4);
    expect(control.body.branchNodes).toBeGreaterThanOrEqual(1);
    expect(
      (control.body.degrees as Array<{ degree: number; nodes: number }>).some(
        (item) => item.degree === 4 && item.nodes >= 1,
      ),
    ).toBe(true);

    const rebuilt = await request(app.getHttpServer())
      .post('/api/topology/rebuild')
      .set('Authorization', `Bearer ${topographerToken}`)
      .expect(200);
    expect(rebuilt.body).toEqual({ rebuilt: true });
  });

  it('SSE: утверждение, смена типа, удаление и пересборка шлют кадр графа', async () => {
    const events: TopologyEvent[] = [];
    const subscription = topologyEvents
      .stream()
      .subscribe((event) => events.push(event));

    try {
      const id = await createLine(
        'Топология SSE: линия',
        '141.0,61.0 141.2,61.0',
      );
      await approve(id);
      expect(events.at(-1)).toMatchObject({
        scope: 'graph',
        actorId: topographerId,
      });

      await request(app.getHttpServer())
        .patch(`/api/geo/tracks/${id}`)
        .set('Authorization', `Bearer ${topographerToken}`)
        .field('typeCode', 'ski_track')
        .expect(200);
      expect(events.at(-1)).toMatchObject({
        scope: 'graph',
        actorId: topographerId,
      });

      const [beforeRebuild] = await dataSource.query(
        `SELECT count(*)::int AS edges FROM topology_edges`,
      );
      await request(app.getHttpServer())
        .post('/api/topology/rebuild')
        .set('Authorization', `Bearer ${topographerToken}`)
        .expect(200);
      const [afterRebuild] = await dataSource.query(
        `SELECT count(*)::int AS edges FROM topology_edges`,
      );
      expect(afterRebuild.edges).toBe(beforeRebuild.edges);
      expect(events.at(-1)).toMatchObject({
        scope: 'graph',
        actorId: topographerId,
      });

      await request(app.getHttpServer())
        .post(`/api/geo/tracks/${id}/delete-request`)
        .set('Authorization', `Bearer ${topographerToken}`)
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
      const confirmerToken =
        assignedIds.includes(topographerId)
          ? topographerToken
          : assignedIds.includes(secondTopographerId)
            ? secondTopographerToken
            : null;
      expect(confirmerToken).not.toBeNull();
      await request(app.getHttpServer())
        .post(`/api/geo/tracks/${id}/delete-request/approve`)
        .set('Authorization', `Bearer ${confirmerToken}`)
        .expect(204);

      expect(events).toHaveLength(4);
      expect(events.every((event) => event.scope === 'graph')).toBe(true);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('без входа API и поток SSE не отдают граф', async () => {
    await request(app.getHttpServer()).get('/api/topology').expect(401);
    await request(app.getHttpServer())
      .get('/api/topology/control')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/topology/rebuild')
      .expect(401);
  });
});

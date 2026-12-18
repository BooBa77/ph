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
 * «Тропы», шаг 7 (18.12.2026): треки походов в PostGIS и тип «Поход».
 *
 * Проверяем то, чего не видит юнит:
 *
 * - геометрия и предполагаемых, и итоговых треков похода ложится в
 *   `trip_tracks.geom` (PostGIS, SRID 4326), а «Гостевая» строит карту
 *   по ней (`nktj`, а не по ключам `nktl`);
 * - «Тропы» показывают итоговые утверждённые треки завершённых походов
 *   как read-only объекты типа `trip`: имя похода, обложка, даты, состав,
 *   `trip.id` отдельным полем; проверка и чат чужие (review null);
 * - отменённый и незавершённый походы в «Походы» не попадают;
 * - приватный поход виден своему организатору и не виден постороннему;
 * - фильтр типов и фильтр автора (организатор) работают.
 *
 * Тест сам заводит пользователей, объект-цель и походы и убирает их.
 * Справочник типов (включая `trip`) приходит из миграций.
 */
describe('«Тропы»: треки походов в PostGIS и тип «Поход» (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let organizerToken: string;
  let organizerId: string;
  let outsiderToken: string;
  let outsiderId: string;
  let goalObjectId: string;
  let lastCode: string | null = null;
  const tripIds: string[] = [];

  const BBOX = '103,51,104,52';
  const date = '2026-12-18T10:00:00.000Z';
  const stamp = Date.now();

  const gpx = (name: string, lon: number, lat: number): string =>
    `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk><name>${name}</name><trkseg>
    <trkpt lat="${lat}" lon="${lon}"/>
    <trkpt lat="${(lat + 0.05).toFixed(2)}" lon="${(lon + 0.05).toFixed(2)}"/>
  </trkseg></trk>
</gpx>`;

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

  async function createTrip(
    token: string,
    body: Record<string, unknown> = {},
  ): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/trips')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goalObjectId: Number(goalObjectId),
        status: 'planning',
        startsAt: date,
        endsAt: date,
        ...body,
      })
      .expect(201);

    const id = response.body.id as string;
    tripIds.push(id);
    return id;
  }

  async function complete(tripId: string, coverUrl?: string): Promise<void> {
    await dataSource.query(
      `UPDATE trips
          SET completed_at = now(),
              photo_url = COALESCE($2, photo_url)
        WHERE id = $1`,
      [tripId, coverUrl ?? null],
    );
  }

  async function addGpxTrack(
    token: string,
    tripId: string,
    name: string,
    lon: number,
    lat: number,
  ): Promise<{ trackId: string; mapUrl: string | null }> {
    const response = await request(app.getHttpServer())
      .post(`/api/trips/${tripId}/tracks/gpx`)
      .set('Authorization', `Bearer ${token}`)
      .field('name', name)
      .attach('file', Buffer.from(gpx(name, lon, lat)), 'track.gpx')
      .expect(200);

    const track = (response.body.tracks as Array<{ id: string; name: string }>).find(
      (item) => item.name === name,
    );
    expect(track).toBeDefined();

    return {
      trackId: track!.id,
      mapUrl: response.body.mapUrl as string | null,
    };
  }

  async function listTrips(
    token: string,
    query = `bbox=${BBOX}&types=trip`,
  ): Promise<Array<{
    id: string;
    geometry: { type: string };
    properties: {
      id: string;
      name: string;
      author: { id: string };
      description: string | null;
      lengthMeters: number | null;
      review: unknown;
      trip: {
        id: string;
        name: string;
        coverUrl: string | null;
        startsAt: string | null;
        endsAt: string | null;
        participants: Array<{
          id: string;
          displayName: string;
          isOrganizer: boolean;
        }>;
      } | null;
      type: { code: string };
    };
  }>> {
    const response = await request(app.getHttpServer())
      .get(`/api/geo/objects?${query}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    return response.body.features as never;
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

    const organizer = await login(`geo-step7-owner-${stamp}@example.com`);
    organizerToken = organizer.token;
    organizerId = organizer.id;

    const outsider = await login(`geo-step7-other-${stamp}@example.com`);
    outsiderToken = outsider.token;
    outsiderId = outsider.id;

    const goal = await dataSource.query(
      `INSERT INTO objects (name, type) VALUES ($1, 'peak') RETURNING id`,
      [`Цель шага 7 ${stamp}`],
    );
    goalObjectId = goal[0].id;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      if (tripIds.length > 0) {
        await dataSource.query(
          'DELETE FROM trips WHERE id = ANY($1::bigint[])',
          [tripIds],
        );
      }
      if (goalObjectId) {
        await dataSource.query('DELETE FROM objects WHERE id = $1', [
          goalObjectId,
        ]);
      }
      // Приватный поход мог оставить «внимание»/уведомления на организатора;
      // пользователи удаляются после походов.
      await dataSource.query(
        'DELETE FROM users WHERE id = ANY($1::uuid[])',
        [[organizerId, outsiderId]],
      );
    }
    await app?.close();
  });

  it('итоговый трек завершённого похода: геометрия в PostGIS, «Поход» в «Тропах»', async () => {
    const tripId = await createTrip(organizerToken, {
      announcement: 'Итоговый трек шага 7',
    });
    await complete(tripId, '/api/uploads/photos/cover-step7.webp');

    const added = await addGpxTrack(
      organizerToken,
      tripId,
      'Итоговая часть',
      103.5,
      51.5,
    );

    // «Гостевая» строит карту из `geom`, а не из ключей nakarte.
    expect(added.mapUrl).toContain('nktj=');
    expect(added.mapUrl).not.toContain('nktl=');

    const geometry = await dataSource.query(
      `SELECT ST_SRID(geom) AS srid,
              GeometryType(geom) AS kind,
              ST_IsEmpty(geom) AS empty,
              ST_Length(geom::geography) AS length_m
         FROM trip_tracks
        WHERE id = $1`,
      [added.trackId],
    );
    expect(geometry[0]).toMatchObject({
      srid: 4326,
      kind: 'LINESTRING',
      empty: false,
    });
    expect(Number(geometry[0].length_m)).toBeGreaterThan(1000);

    // Организатор видит свой поход, и он завершён и с обложкой.
    const features = await listTrips(organizerToken);
    const feature = features.find(
      (item) => item.properties.trip?.id === tripId,
    );

    expect(feature).toBeDefined();
    expect(feature!.geometry.type).toBe('LineString');
    expect(feature!.properties).toMatchObject({
      name: `Цель шага 7 ${stamp}`,
      type: { code: 'trip' },
      author: { id: organizerId },
      review: null,
      trip: {
        id: tripId,
        name: `Цель шага 7 ${stamp}`,
        coverUrl: '/api/uploads/photos/cover-step7.webp',
        startsAt: date,
        endsAt: date,
      },
    });
    expect(feature!.properties.id).not.toBe(feature!.properties.trip?.id);
    expect(feature!.properties.id).toContain('trip-track:');
    expect(feature!.properties.lengthMeters).toBeGreaterThan(1000);
    expect(
      feature!.properties.trip?.participants.some(
        (person) => person.id === organizerId && person.isOrganizer,
      ),
    ).toBe(true);

    // Тот же поход виден постороннему: он публичный.
    const publicFeatures = await listTrips(outsiderToken);
    expect(
      publicFeatures.some((item) => item.properties.trip?.id === tripId),
    ).toBe(true);

    // Фильтр типов: без `trip` «Похода» нет.
    const withoutTrip = await listTrips(
      organizerToken,
      `bbox=${BBOX}&types=trail`,
    );
    expect(
      withoutTrip.some((item) => item.properties.trip?.id === tripId),
    ).toBe(false);

    // Фильтр автора — организатор похода.
    const byOrganizer = await listTrips(
      organizerToken,
      `bbox=${BBOX}&types=trip&authors=${organizerId}`,
    );
    expect(
      byOrganizer.some((item) => item.properties.trip?.id === tripId),
    ).toBe(true);
    const byOutsider = await listTrips(
      organizerToken,
      `bbox=${BBOX}&types=trip&authors=${outsiderId}`,
    );
    expect(
      byOutsider.some((item) => item.properties.trip?.id === tripId),
    ).toBe(false);

    // Экспорт GPX «Троп» включает поход: одна линия, имя похода.
    const gpxExport = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=${BBOX}&types=trip`)
      .set('Authorization', `Bearer ${organizerToken}`)
      .expect(200);
    const gpxText = gpxExport.text ?? gpxExport.body.toString('utf8');
    expect(gpxText).toContain(`Цель шага 7 ${stamp}`);
    expect(gpxText).toContain('<type>Поход</type>');
  });

  it('предполагаемый трек кладётся в PostGIS и в «Походы» не попадает', async () => {
    const tripId = await createTrip(organizerToken, {
      announcement: 'Ещё не состоявшийся',
    });

    const added = await addGpxTrack(
      organizerToken,
      tripId,
      'Планируемая часть',
      103.55,
      51.55,
    );

    expect(added.mapUrl).toContain('nktj=');

    const geometry = await dataSource.query(
      `SELECT ST_SRID(geom) AS srid,
              GeometryType(geom) AS kind
         FROM trip_tracks
        WHERE id = $1`,
      [added.trackId],
    );
    expect(geometry[0]).toMatchObject({ srid: 4326, kind: 'LINESTRING' });

    // Поход не завершён — «Похода» в «Тропах» нет.
    const features = await listTrips(organizerToken);
    expect(
      features.some((item) => item.properties.trip?.id === tripId),
    ).toBe(false);

    // Отменённый поход тоже не означает «состоявшийся».
    const cancelledTripId = await createTrip(organizerToken, {
      announcement: 'Отменённый',
    });
    await complete(cancelledTripId);
    await addGpxTrack(
      organizerToken,
      cancelledTripId,
      'Отменённая часть',
      103.56,
      51.56,
    );
    await dataSource.query(
      'UPDATE trips SET cancelled_at = now() WHERE id = $1',
      [cancelledTripId],
    );

    const afterCancel = await listTrips(organizerToken);
    expect(
      afterCancel.some((item) => item.properties.trip?.id === cancelledTripId),
    ).toBe(false);
  });

  it('приватный поход: организатору виден, постороннему — нет', async () => {
    const tripId = await createTrip(organizerToken, {
      visibility: 'private',
      announcement: 'Закрытый поход',
    });
    await complete(tripId);
    await addGpxTrack(
      organizerToken,
      tripId,
      'Закрытая часть',
      103.57,
      51.57,
    );

    const ownerFeatures = await listTrips(organizerToken);
    expect(
      ownerFeatures.some((item) => item.properties.trip?.id === tripId),
    ).toBe(true);

    const otherFeatures = await listTrips(outsiderToken);
    expect(
      otherFeatures.some((item) => item.properties.trip?.id === tripId),
    ).toBe(false);

    // Экспорт уважает ту же видимость.
    const otherExport = await request(app.getHttpServer())
      .get(`/api/geo/export.gpx?bbox=${BBOX}&types=trip`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(200);
    const text = otherExport.text ?? otherExport.body.toString('utf8');
    expect(text).not.toContain('Закрытый поход');
  });

  it('несколько сегментов GPX хранятся как MultiLineString и рисуются на карте', async () => {
    const tripId = await createTrip(organizerToken, {
      announcement: 'Два сегмента',
    });
    await complete(tripId);

    const multiGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk><name>Два сегмента</name>
    <trkseg>
      <trkpt lat="51.40" lon="103.40"/>
      <trkpt lat="51.45" lon="103.45"/>
    </trkseg>
    <trkseg>
      <trkpt lat="51.50" lon="103.50"/>
      <trkpt lat="51.55" lon="103.55"/>
    </trkseg>
  </trk>
</gpx>`;

    const added = await request(app.getHttpServer())
      .post(`/api/trips/${tripId}/tracks/gpx`)
      .set('Authorization', `Bearer ${organizerToken}`)
      .field('name', 'Два сегмента')
      .attach('file', Buffer.from(multiGpx), 'multi.gpx')
      .expect(200);

    const trackId = (
      added.body.tracks as Array<{ id: string; name: string }>
    ).find((item) => item.name === 'Два сегмента')!.id;

    const geometry = await dataSource.query(
      `SELECT GeometryType(geom) AS kind FROM trip_tracks WHERE id = $1`,
      [trackId],
    );
    expect(geometry[0]?.kind).toBe('MULTILINESTRING');

    const features = await listTrips(organizerToken);
    const feature = features.find(
      (item) => item.properties.trip?.id === tripId,
    );
    expect(feature?.geometry.type).toBe('MultiLineString');

    // Карта «Гостевой» тоже собрана по геометрии из PostGIS.
    expect(added.body.mapUrl).toContain('nktj=');
  });
});

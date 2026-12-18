/**
 * Демо-данные гео-слоя «Треки и маршруты» (15.12.2026).
 *
 * **Только dev.** Типы и тестовые объекты — данные, а не схема, поэтому
 * отдельный идемпотентный сид, а не миграция 136. На прод он не заливается:
 * при `NODE_ENV=production` скрипт сразу отказывается работать.
 *
 * Что создаёт:
 * - справочник `geo_types`: линейные — дорога, дорога заросшая, тропа
 *   торная, тропка, экотропа, лыжня, маршрут, поход; точечные — стоянка,
 *   мост, брод, изба, источник, кордон, загадка (как в миграции 140);
 * - три демо-автора (`users`) с фиксированными UUID;
 * - тестовые объекты в районе Байкала с разными авторами, датами и
 *   описаниями;
 * - локальные фото-заглушки WebP в upload-хранилище бэкенда
 *   (`<uploads>/photos/geo/…`), которые раздаются статикой как
 *   `/api/uploads/photos/geo/…`. Внешних URL нет.
 *
 * Идемпотентность: типы обновляются по `code`; объект ищется по
 * (название, тип, автор) и обновляется, фото — по (объект, URL). Повторный
 * запуск не плодит дублей и не трогает чужие объекты.
 *
 * Запуск из каталога backend (нужна живая dev-база и собранный PostGIS):
 *   node scripts/seed-geo-demo.mjs
 *   npm run seed:geo-demo
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import pg from 'pg';
import sharp from 'sharp';

if (process.env.NODE_ENV === 'production') {
  console.error('seed:geo-demo — демо-данные только для dev; в production не запускается');
  process.exit(2);
}

const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
  process.exit(2);
}

/** Каталог upload-хранилища: как у бэкенда, по умолчанию локальный `uploads`. */
const UPLOADS_DIR = resolve(process.env.UPLOADS_DIR ?? 'uploads');
const GEO_PHOTOS_DIR = join(UPLOADS_DIR, 'photos', 'geo');
const PHOTO_URL_PREFIX = '/api/uploads/photos/geo';

/** Демо-авторы. UUID фиксированы, чтобы повторный запуск не создавал новых. */
const AUTHORS = [
  { id: 'a0000000-0000-4000-8000-000000000001', displayName: 'Ирина Соколова' },
  { id: 'a0000000-0000-4000-8000-000000000002', displayName: 'Максим Ветров' },
  { id: 'a0000000-0000-4000-8000-000000000003', displayName: 'Ольга Кедрова' },
];

/**
 * Типы для демо с порядком показа и стилем.
 *
 * Список совпадает с миграцией 140: справочник заказной, лишние демо-типы
 * убраны. Сид только обновляет эти записи и не возвращает старые.
 */
const TYPES = [
  { code: 'road', name: 'Дорога', geometryKind: 'line', icon: 'road', color: '#78716c', sortOrder: 10 },
  { code: 'overgrown_road', name: 'Дорога заросшая', geometryKind: 'line', icon: 'road', color: '#4d7c0f', sortOrder: 20 },
  { code: 'packed_trail', name: 'Тропа торная', geometryKind: 'line', icon: 'route', color: '#b45309', sortOrder: 30 },
  { code: 'trail', name: 'Тропка', geometryKind: 'line', icon: 'route', color: '#b45309', sortOrder: 40 },
  { code: 'ecotrail', name: 'Экотропа', geometryKind: 'line', icon: 'leaf', color: '#15803d', sortOrder: 50 },
  { code: 'ski_track', name: 'Лыжня', geometryKind: 'line', icon: 'snowflake', color: '#0284c7', sortOrder: 60 },
  { code: 'route', name: 'Маршрут', geometryKind: 'line', icon: 'map-2', color: '#7c3aed', sortOrder: 70 },
  { code: 'trip', name: 'Поход', geometryKind: 'line', icon: 'backpack', color: '#0d9488', sortOrder: 80 },
  { code: 'camp', name: 'Стоянка', geometryKind: 'point', icon: 'tent', color: '#15803d', sortOrder: 100 },
  { code: 'bridge', name: 'Мост', geometryKind: 'point', icon: 'bridge', color: '#475569', sortOrder: 110 },
  { code: 'ford', name: 'Брод', geometryKind: 'point', icon: 'waves', color: '#0f766e', sortOrder: 120 },
  { code: 'hut', name: 'Изба', geometryKind: 'point', icon: 'home', color: '#92400e', sortOrder: 130 },
  { code: 'spring', name: 'Источник', geometryKind: 'point', icon: 'bottle', color: '#0369a1', sortOrder: 140 },
  { code: 'cordon', name: 'Кордон', geometryKind: 'point', icon: 'barrier', color: '#be123c', sortOrder: 150 },
  { code: 'riddle', name: 'Загадка', geometryKind: 'point', icon: 'question', color: '#a21caf', sortOrder: 160 },
];

/**
 * Демо-объекты. Координаты — [долгота, широта], район Байкала.
 * У точек обязательно описание и хотя бы одно фото; у линий — автор, дата
 * создания и тип.
 */
const OBJECTS = [
  {
    type: 'hut',
    name: 'Изба на Малом Море',
    author: AUTHORS[0].id,
    createdAt: '2026-11-21T09:30:00+08:00',
    description:
      'Бревенчатая изба на берегу Малого Моря: четыре полки, печка-буржуйка и запас дров под навесом. Вода — из родника в двухстах метрах.',
    geometry: { type: 'Point', coordinates: [106.9, 53.05] },
    photos: [
      { file: 'geo-demo-hut-malo-more-1.webp', palette: ['#dbeafe', '#93c5fd', '#1e3a8a'] },
      { file: 'geo-demo-hut-malo-more-2.webp', palette: ['#fef3c7', '#fcd34d', '#92400e'] },
    ],
  },
  {
    type: 'camp',
    name: 'Стоянка у мыса Хадарта',
    author: AUTHORS[1].id,
    createdAt: '2026-11-28T12:15:00+08:00',
    description:
      'Ровная площадка под две палатки на самом мысу. Есть костровище и импровизированный стол из плоского камня; ветер с Байкала чувствуется всегда.',
    geometry: { type: 'Point', coordinates: [107.25, 53.35] },
    photos: [
      { file: 'geo-demo-camp-hadarta-1.webp', palette: ['#dcfce7', '#86efac', '#14532d'] },
    ],
  },
  {
    type: 'spring',
    name: 'Родник Серебряный',
    author: AUTHORS[2].id,
    createdAt: '2026-12-03T08:05:00+08:00',
    description:
      'Оборудованный родник у тропы: труба, деревянный настил и ковш. Вода холодная даже в августе, набирают все, кто идёт к Большим Котам.',
    geometry: { type: 'Point', coordinates: [105.6, 51.75] },
    photos: [
      { file: 'geo-demo-spring-serebryany-1.webp', palette: ['#e0f2fe', '#7dd3fc', '#075985'] },
    ],
  },
  {
    type: 'ford',
    name: 'Брод через Гаргу',
    author: AUTHORS[0].id,
    createdAt: '2026-10-16T14:40:00+08:00',
    description:
      'Брод через Гаргу по автомобильной грунтовке. После дождей вода поднимается до колена, камни скользкие — лучше переходить со страховкой.',
    geometry: { type: 'Point', coordinates: [109.3, 53.55] },
    photos: [
      { file: 'geo-demo-ford-garga-1.webp', palette: ['#ccfbf1', '#5eead4', '#134e4a'] },
    ],
  },
  {
    type: 'bridge',
    name: 'Мост через Снежную',
    author: AUTHORS[1].id,
    createdAt: '2026-09-09T10:20:00+08:00',
    description:
      'Пешеходный подвесной мост через Снежную. Зимой настил обледеневает, поручни местами расшатаны — проходить по одному.',
    geometry: { type: 'Point', coordinates: [104.9, 51.55] },
    photos: [
      { file: 'geo-demo-bridge-snezhnaya-1.webp', palette: ['#e2e8f0', '#94a3b8', '#1e293b'] },
    ],
  },
  {
    type: 'trail',
    name: 'Тропа Листвянка — Большие Коты',
    author: AUTHORS[0].id,
    createdAt: '2026-08-05T07:50:00+08:00',
    description:
      'Пешая тропа вдоль западного берега Байкала: набор высоты плавный, но подъёмов и спусков много. Крутых участков нет, зато есть длинные каменные косы.',
    geometry: {
      type: 'LineString',
      coordinates: [
        [105.07, 51.87],
        [105.25, 51.88],
        [105.45, 51.9],
        [105.55, 51.92],
      ],
    },
    photos: [],
  },
  {
    type: 'ski_track',
    name: 'Лыжня по Кругобайкальской',
    author: AUTHORS[1].id,
    createdAt: '2026-12-01T09:10:00+08:00',
    description:
      'Размеченная лыжня по старой Кругобайкальской дороге: накат держится после снегопада, но на тоннельных участках может быть лёд.',
    geometry: {
      type: 'LineString',
      coordinates: [
        [104.25, 51.85],
        [104.45, 51.82],
        [104.65, 51.8],
        [104.85, 51.78],
      ],
    },
    photos: [],
  },
  {
    type: 'route',
    name: 'Маршрут Турка — Гремячинск',
    author: AUTHORS[2].id,
    createdAt: '2026-11-10T11:00:00+08:00',
    description:
      'Двухдневный маршрут по южному берегу: Турка — Гремячинск. Ночёвка на стоянке у большого валуна, вода из ручьёв, магазинов на пути нет.',
    geometry: {
      type: 'LineString',
      coordinates: [
        [107.2, 52.5],
        [107.45, 52.4],
        [107.7, 52.35],
        [107.95, 52.3],
      ],
    },
    photos: [],
  },
];

/** WKT для `ST_GeomFromText`: точка или линия, координаты [lon, lat]. */
function toWkt(geometry) {
  if (geometry.type === 'Point') {
    const [lon, lat] = geometry.coordinates;
    return `POINT(${lon} ${lat})`;
  }
  const points = geometry.coordinates.map(([lon, lat]) => `${lon} ${lat}`).join(', ');
  return `LINESTRING(${points})`;
}

/** Нарисовать локальную фото-заглушку WebP (без текста, чтобы не зависеть от шрифтов). */
async function makePlaceholderWebp(palette) {
  const [skyTop, skyBottom, ground] = palette;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${skyTop}"/>
      <stop offset="1" stop-color="${skyBottom}"/>
    </linearGradient>
  </defs>
  <rect width="800" height="500" fill="url(#sky)"/>
  <circle cx="620" cy="120" r="54" fill="#fff7d6" opacity="0.9"/>
  <path d="M0 420 L180 260 L320 380 L480 220 L640 390 L800 300 L800 500 L0 500 Z" fill="${ground}" opacity="0.82"/>
  <path d="M0 470 L250 340 L420 440 L610 330 L800 430 L800 500 L0 500 Z" fill="${ground}" opacity="0.95"/>
  <path d="M0 0 L800 0 L800 60 Q400 110 0 60 Z" fill="#ffffff" opacity="0.18"/>
</svg>`;

  return sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer();
}

await mkdir(GEO_PHOTOS_DIR, { recursive: true });

const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  await client.query('BEGIN');

  for (const author of AUTHORS) {
    await client.query(
      `INSERT INTO users (id, display_name)
       VALUES ($1, $2)
       ON CONFLICT (id) DO NOTHING`,
      [author.id, author.displayName],
    );
  }

  for (const type of TYPES) {
    await client.query(
      `INSERT INTO geo_types (code, name, geometry_kind, icon, color, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (code) DO UPDATE SET
         name = EXCLUDED.name,
         geometry_kind = EXCLUDED.geometry_kind,
         icon = EXCLUDED.icon,
         color = EXCLUDED.color,
         sort_order = EXCLUDED.sort_order`,
      [
        type.code,
        type.name,
        type.geometryKind,
        type.icon,
        type.color,
        type.sortOrder,
      ],
    );
  }

  const typeRows = await client.query('SELECT id, code FROM geo_types');
  const typeIdByCode = new Map(typeRows.rows.map((row) => [row.code, row.id]));

  for (const object of OBJECTS) {
    const typeId = typeIdByCode.get(object.type);
    if (!typeId) throw new Error(`Не найден тип ${object.type}`);

    const existing = await client.query(
      `SELECT id FROM geo_objects
        WHERE name = $1 AND type_id = $2 AND author_user_id = $3`,
      [object.name, typeId, object.author],
    );

    let objectId;
    if (existing.rows.length > 0) {
      objectId = existing.rows[0].id;
      await client.query(
        `UPDATE geo_objects
            SET geom = ST_GeomFromText($1, 4326),
                description = $2,
                created_at = $3,
                updated_at = $3
          WHERE id = $4`,
        [toWkt(object.geometry), object.description, object.createdAt, objectId],
      );
    } else {
      const inserted = await client.query(
        `INSERT INTO geo_objects
           (type_id, name, geom, description, author_user_id, created_at, updated_at)
         VALUES ($1, $2, ST_GeomFromText($3, 4326), $4, $5, $6, $6)
         RETURNING id`,
        [
          typeId,
          object.name,
          toWkt(object.geometry),
          object.description,
          object.author,
          object.createdAt,
        ],
      );
      objectId = inserted.rows[0].id;
    }

    for (let index = 0; index < object.photos.length; index += 1) {
      const photo = object.photos[index];
      const data = await makePlaceholderWebp(photo.palette);
      await writeFile(join(GEO_PHOTOS_DIR, photo.file), data);
      const photoUrl = `${PHOTO_URL_PREFIX}/${photo.file}`;

      const photoRow = await client.query(
        `INSERT INTO photos (id, url, uploaded_by_user_id)
         VALUES (gen_random_uuid(), $1, $2)
         ON CONFLICT (url) DO UPDATE SET
           uploaded_by_user_id = EXCLUDED.uploaded_by_user_id
         RETURNING id`,
        [photoUrl, object.author],
      );
      await client.query(
        `INSERT INTO geo_object_photos (object_id, photo_id, sort_order)
         VALUES ($1, $2, $3)
         ON CONFLICT (object_id, photo_id) DO UPDATE SET
           sort_order = EXCLUDED.sort_order`,
        [objectId, photoRow.rows[0].id, index],
      );
    }
  }

  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  await client.end();
  throw error;
}

const summary = await client.query(`
  SELECT
    (SELECT count(*)::int FROM geo_types) AS types,
    (SELECT count(*)::int FROM geo_objects) AS objects,
    (SELECT count(*)::int FROM geo_object_photos) AS photos
`);
const created = summary.rows[0];
await client.end();

console.log(
  `Демо гео-объектов: типов ${created.types}, объектов ${created.objects}, фото ${created.photos}`,
);

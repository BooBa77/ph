import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Цвета линейных типов «Троп» (19.12.2026, миграция 148).
 *
 * Владелец задал оформление линий: дороги тёмно-серые, тропы коричневые,
 * у «Лыжни» внутренняя серая (белая внешняя обводка задаётся на
 * фронтенде). Толщина и пунктир в справочнике не хранятся — они в
 * `frontend/src/components/tracks/geo-line-style.ts`.
 */
const COLORS: ReadonlyArray<{
  code: string;
  color: string;
  previous: string;
}> = [
  { code: 'road', color: '#3f3f46', previous: '#78716c' },
  { code: 'overgrown_road', color: '#3f3f46', previous: '#4d7c0f' },
  { code: 'packed_trail', color: '#7c4a21', previous: '#b45309' },
  { code: 'trail', color: '#7c4a21', previous: '#b45309' },
  { code: 'ecotrail', color: '#7c4a21', previous: '#15803d' },
  { code: 'ski_track', color: '#6b7280', previous: '#0284c7' },
];

export class GeoLineColors1792442000000 implements MigrationInterface {
  name = 'GeoLineColors1792442000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const item of COLORS) {
      await queryRunner.query(
        `UPDATE "geo_types" SET "color" = $1 WHERE "code" = $2`,
        [item.color, item.code],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const item of COLORS) {
      await queryRunner.query(
        `UPDATE "geo_types" SET "color" = $1 WHERE "code" = $2`,
        [item.previous, item.code],
      );
    }
  }
}

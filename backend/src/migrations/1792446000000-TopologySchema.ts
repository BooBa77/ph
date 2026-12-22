import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг «Топология» — схема (22.12.2026, миграция 152).
 *
 * Решения заказчика от 22.12.2026:
 *
 * 1. Треки после публикации неизменяемы, все привязки и совмещения делаются
 *    один раз при публикации. Таблицы привязок/контактов нет: контакт — это
 *    позиция геометрии; совпавшие точки и пересечения при сборке топологии
 *    станут одним узлом. Узел не принадлежит треку-основателю и остаётся,
 *    пока на него ссылаются оставшиеся принятые треки.
 * 2. Топология строится только по принятым трекам
 *    (`geo_objects.approved_at IS NOT NULL`). Сырые треки в граф не входят;
 *    их удаление и отклонение граф не меняют. Пересчёт при удалении
 *    принятого трека — логика следующей сессии, не схема.
 * 3. Служебные развилки — отдельная таблица `geo_track_forks`, не
 *    `geo_objects` и не `geo_types`. Родитель — линейный geo-объект,
 *    `ON DELETE CASCADE`; точка в WGS 84; `arms` — ожидаемая итоговая
 *    степень узла: 3 = Y/У, 4 = X/Х, 6 = Ж. Без проверки топографом,
 *    видны всем. Когда все лучи собраны, развилка удаляется (логика
 *    следующей сессии).
 * 4. Сети: `main` — все не-лыжные типы, `ski` — отдельная лыжная сеть.
 *    Пересечение лыжни с обычной сетью общего узла не создаёт. Сезонная
 *    очистка сейчас не реализуется, но `network` у узлов и рёбер есть уже
 *    в схеме.
 * 5. Высоты сохраняем, топология остаётся двумерной:
 *    `geo_objects.elevation_profile jsonb NULL` — массив компонентов
 *    геометрии, каждый компонент — массив высот по вершинам в том же
 *    порядке (Point — `[[z]]`, LineString — `[[z1,z2,…]]`,
 *    MultiLineString — по массиву на линию); пропущенная высота — `null`,
 *    высот нет — SQL `NULL`. У развилки — `altitude_m double precision
 *    NULL`. Разбор KML/GPX — следующая сессия.
 * 6. 10 м — стартовый допуск поиска кандидатов при публикации, а не порог
 *    объединения узлов; правило 5 м и замыкание через 2×5 м — позже по
 *    реальным трекам. В этой миграции не реализуются.
 * 7. Доступность и веса — следующей сессией; поля сети и высот под них уже
 *    подготовлены.
 *
 * Права `ph_app` на новые таблицы и последовательности выдаются здесь же:
 * на проде роль отделена от владельца схемы. Новая колонка
 * `geo_objects.elevation_profile` отдельного GRANT не требует — привилегия
 * на таблицу `geo_objects` уже есть.
 */
export class TopologySchema1792446000000 implements MigrationInterface {
  name = 'TopologySchema1792446000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "geo_objects" ADD COLUMN "elevation_profile" jsonb`,
    );

    await queryRunner.query(`
      CREATE TABLE "geo_track_forks" (
        "id" BIGSERIAL NOT NULL,
        "track_id" bigint NOT NULL,
        "geom" geometry(Point,4326) NOT NULL,
        "arms" smallint NOT NULL,
        "altitude_m" double precision,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_track_forks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_geo_track_forks_track"
          FOREIGN KEY ("track_id") REFERENCES "geo_objects"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "chk_geo_track_forks_arms" CHECK ("arms" IN (3, 4, 6))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_track_forks_track_id"
        ON "geo_track_forks" ("track_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_track_forks_geom"
        ON "geo_track_forks" USING GIST ("geom")`,
    );

    await queryRunner.query(`
      CREATE TABLE "topology_nodes" (
        "id" BIGSERIAL NOT NULL,
        "network" character varying(8) NOT NULL DEFAULT 'main',
        "geom" geometry(Point,4326) NOT NULL,
        "fork_id" bigint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_topology_nodes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_topology_nodes_fork"
          FOREIGN KEY ("fork_id") REFERENCES "geo_track_forks"("id")
          ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT "chk_topology_nodes_network"
          CHECK ("network" IN ('main', 'ski'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_nodes_geom"
        ON "topology_nodes" USING GIST ("geom")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_nodes_network"
        ON "topology_nodes" ("network")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_nodes_fork_id"
        ON "topology_nodes" ("fork_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "topology_edges" (
        "id" BIGSERIAL NOT NULL,
        "network" character varying(8) NOT NULL DEFAULT 'main',
        "geom" geometry(LineString,4326) NOT NULL,
        "node_a_id" bigint NOT NULL,
        "node_b_id" bigint NOT NULL,
        "type_id" bigint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_topology_edges" PRIMARY KEY ("id"),
        CONSTRAINT "FK_topology_edges_node_a"
          FOREIGN KEY ("node_a_id") REFERENCES "topology_nodes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_topology_edges_node_b"
          FOREIGN KEY ("node_b_id") REFERENCES "topology_nodes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_topology_edges_type"
          FOREIGN KEY ("type_id") REFERENCES "geo_types"("id")
          ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "chk_topology_edges_network"
          CHECK ("network" IN ('main', 'ski'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_edges_geom"
        ON "topology_edges" USING GIST ("geom")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_edges_network"
        ON "topology_edges" ("network")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_edges_node_a_id"
        ON "topology_edges" ("node_a_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_topology_edges_node_b_id"
        ON "topology_edges" ("node_b_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_track_forks" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_track_forks_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "topology_nodes" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "topology_nodes_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "topology_edges" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "topology_edges_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_topology_edges_node_b_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_topology_edges_node_a_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_topology_edges_network"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_topology_edges_geom"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "topology_edges"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_topology_nodes_fork_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_topology_nodes_network"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_topology_nodes_geom"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "topology_nodes"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_geo_track_forks_geom"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_geo_track_forks_track_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_track_forks"`);

    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP COLUMN IF EXISTS "elevation_profile"`,
    );
  }
}

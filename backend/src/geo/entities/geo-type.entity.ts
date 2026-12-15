import {
  Check,
  Column,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** Вид геометрии объекта: точка или линия. */
export type GeoGeometryKind = 'point' | 'line';

/**
 * Тип гео-объекта «Треков и маршрутов» (15.12.2026, миграция 136).
 *
 * Отдельный слой, не связанный с существующим справочником `objects`
 * («Природа Байкала»): здесь типы — контракт карты и фильтров, а не
 * свободный текст. `code` стабилен и не меняется, `geometry_kind` говорит,
 * как рисовать (точка или линия), `icon`/`color` задают стиль, `sort_order` —
 * порядок в фильтре.
 *
 * Лоции на этом шаге не заводятся: заказчик просил только тропы, лыжни,
 * маршруты, избы, стоянки, родники, броды и мосты.
 */
@Entity('geo_types')
@Unique('UQ_geo_types_code', ['code'])
@Check(
  'chk_geo_types_geometry_kind',
  `"geometry_kind" IN ('point', 'line')`,
)
export class GeoType {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /** Стабильный код: `trail`, `hut`, `spring`… */
  @Column({ type: 'varchar', length: 32 })
  code: string;

  /** Название для человека: «Тропа», «Изба». */
  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** Точка или линия — от этого зависит и отрисовка, и экспорт в GPX. */
  @Column({ name: 'geometry_kind', type: 'varchar', length: 8 })
  geometryKind: GeoGeometryKind;

  /** Имя иконки для интерфейса (Tabler, как у остальных разделов). */
  @Column({ type: 'varchar', length: 64 })
  icon: string;

  /** Цвет маркера/линии в формате `#rrggbb`. */
  @Column({ type: 'varchar', length: 16 })
  color: string;

  /** Порядок в списке типов; меньше — выше. */
  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;
}

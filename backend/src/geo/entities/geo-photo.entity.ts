import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { GeoFeature } from './geo-feature.entity';

/**
 * Фото гео-объекта (15.12.2026, миграция 136).
 *
 * Одно-много к `geo_objects`: путь к файлу (URL раздачи `/api/uploads/...`)
 * и порядок показа. Файлы лежат в upload-хранилище бэкенда; в демо это
 * локальные заглушки из dev-сида, внешних URL нет.
 */
@Entity('geo_object_photos')
@Index('IDX_geo_object_photos_object', ['objectId'])
@Unique('UQ_geo_object_photos_object_url', ['objectId', 'url'])
export class GeoPhoto {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'object_id', type: 'bigint' })
  objectId: string;

  @ManyToOne(() => GeoFeature, (object) => object.photos, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'object_id',
    foreignKeyConstraintName: 'FK_geo_object_photos_object',
  })
  object: GeoFeature;

  /** Публичный путь файла, например `/api/uploads/photos/geo/hut.webp`. */
  @Column({ type: 'varchar', length: 500 })
  url: string;

  /** Порядок показа; меньше — раньше. */
  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;
}

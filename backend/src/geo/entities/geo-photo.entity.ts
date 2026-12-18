import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Photo } from '../../storage/entities/photo.entity';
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
@Index('UQ_geo_object_photos_object_photo', ['objectId', 'photoId'], {
  unique: true,
})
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

  /** Ссылка на общий фотосклад. */
  @Column({ name: 'photo_id', type: 'uuid' })
  photoId: string;

  @ManyToOne(() => Photo, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_geo_object_photos_photo',
  })
  photo: Photo;

  /** Порядок показа; меньше — раньше. */
  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;
}

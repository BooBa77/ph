import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Photo } from '../../storage/entities/photo.entity';
import { GeoFeature } from './geo-feature.entity';

/**
 * Ожидаемая итоговая степень узла развилки: Y/У, X/Х, пятилучевая или Ж.
 *
 * Пять лучей разрешены миграцией 154 (25.12.2026).
 */
export type GeoTrackForkArms = 3 | 4 | 5 | 6;

/**
 * Служебная развилка на линейном гео-объекте (22.12.2026, миграция 152).
 *
 * Отдельная таблица, а не `geo_objects` и не `geo_types`: развилка — не
 * самостоятельный объект карты, а ожидаемая точка ветвления на конкретном
 * линейном треке. `arms` — ожидаемая итоговая степень узла: 3 — Y/У,
 * 4 — X/Х, 5 — пятилучевая, 6 — Ж. Без проверки топографом, видна всем.
 *
 * Когда все лучи собраны на принятом треке, развилка удаляется (логика
 * следующей сессии). Родитель — линейный geo-объект; при его удалении
 * развилка уходит с ним (`ON DELETE CASCADE`), а узел топологии остаётся:
 * его ссылка `topology_nodes.fork_id` обнуляется (`ON DELETE SET NULL`).
 * Точка — в WGS 84, высота необязательна.
 */
@Entity('geo_track_forks')
@Index('IDX_geo_track_forks_track_id', ['trackId'])
@Index('IDX_geo_track_forks_geom', ['geom'], { spatial: true })
@Check('chk_geo_track_forks_arms', `"arms" IN (3, 4, 5, 6)`)
export class GeoTrackFork {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'track_id', type: 'bigint' })
  trackId: string;

  @ManyToOne(() => GeoFeature, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'track_id',
    foreignKeyConstraintName: 'FK_geo_track_forks_track',
  })
  track: GeoFeature;

  @Column({
    type: 'geometry',
    spatialFeatureType: 'Point',
    srid: 4326,
  })
  geom: string;

  @Column({ type: 'smallint' })
  arms: GeoTrackForkArms;

  /** Высота развилки над уровнем моря; `NULL` — высоты нет. */
  @Column({ name: 'altitude_m', type: 'double precision', nullable: true })
  altitudeM: number | null;

  /** Описание развилки; `NULL` — не задано (25.12.2026, миграция 153). */
  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * Одно фото развилки из общего склада. В форму «Новый трек» оно приходит
   * из точки трека; свои фото для развилки не добавляются. `NULL` — фото нет.
   */
  @Index('IDX_geo_track_forks_photo_id')
  @Column({ name: 'photo_id', type: 'uuid', nullable: true })
  photoId: string | null;

  @ManyToOne(() => Photo, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_geo_track_forks_photo',
  })
  photo: Photo | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

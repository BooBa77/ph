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

import { sqlValues } from '../../users/sport-experience.types';
import { User } from '../../users/entities/user.entity';
import { Trip } from './trip.entity';
import {
  TRACK_MOVEMENT_TYPES,
  TRACK_PHASES,
  type TrackMovementType,
  type TrackPhase,
} from '../trip-tracks.types';

/**
 * Трек похода (12.12.2026).
 *
 * Заказчик 07.12.2026 отменил прежний план «одно поле `trips.track_url`»:
 * у похода треков **несколько** — пешая часть, сплав, только водная часть
 * без заброски. Поэтому строка таблицы, а не колонка похода.
 *
 * - **`nakarte_url`** — ссылка, которую вставил человек. Трек не
 *   скачивается и не хранится у нас: карту рисует nakarte, а мы храним
 *   адрес и подпись. Домен и схему проверяет `normalizeTrackUrl`;
 * - **`author_user_id`** — кто добавил (любой участник, кроме
 *   отказавшегося и приглашённого);
 * - **`movement_type`** — способ перемещения, его ставит автор похода;
 *   `null` — ещё не выбран;
 * - **`description`** — текст с токенами объектов, который пишет автор
 *   похода. Дат, изображений и смайликов там быть не должно — это
 *   ограничивает редактор на экране, а не база;
 * - **`approved_at`/`approved_by`** — «оставленный» трек. Автор похода
 *   удаляет трек или оставляет; оставленный и есть одобренный. Гости
 *   видят только одобренные, участник — ещё и свой, пока он ждёт решения.
 *
 * Индекс `(trip_id)` — список треков всегда читается по походу. Отдельного
 * индекса по автору не нужно: «мои треки» отдельным запросом не ходят.
 */
@Entity('trip_tracks')
@Index('IDX_trip_tracks_trip', ['tripId'])
@Index('IDX_trip_tracks_geom', ['geom'], { spatial: true })
@Check(
  'chk_trip_tracks_movement',
  `"movement_type" IN (${sqlValues(TRACK_MOVEMENT_TYPES)})`,
)
@Check(
  'chk_trip_tracks_phase',
  `"phase" IN (${sqlValues(TRACK_PHASES)})`,
)
@Check(
  'chk_trip_tracks_geom_type',
  `"geom" IS NULL OR GeometryType("geom") IN ('LINESTRING', 'MULTILINESTRING')`,
)
export class TripTrack {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_tracks_trip',
  })
  trip: Trip;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_trip_tracks_author',
  })
  author: User;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'nakarte_url', type: 'text' })
  nakarteUrl: string;

  /**
   * Фаза трека (14.12.2026). `planned` — трек до похода, `result` —
   * итоговый после завершения. Старые строки получили `result` миграцией.
   */
  @Column({
    type: 'varchar',
    length: 16,
    default: 'result',
  })
  phase: TrackPhase;

  @Column({
    name: 'movement_type',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  movementType: TrackMovementType | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * Геометрия трека в PostGIS (18.12.2026, миграция 146).
   *
   * Одна строка `trip_tracks` — одна линия (или несколько сегментов как
   * `MULTILINESTRING`) в WGS 84. Отсюда геометрию берёт «Гостевая» для
   * карты и «Тропы» для типа «Поход»; свойства (имя, обложка, даты,
   * состав) остаются в `trips` и не дублируются. `NULL` — трек старый
   * или nakarte не ответил; сервис дозаполняет его лениво из GPX/ссылки.
   */
  @Column({
    type: 'geometry',
    spatialFeatureType: 'Geometry',
    srid: 4326,
    nullable: true,
  })
  geom: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /** Когда автор похода оставил трек; `null` — ещё ждёт решения. */
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  /** Кто оставил: автор похода. `SET NULL` — человек удалил аккаунт. */
  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'approved_by',
    foreignKeyConstraintName: 'FK_trip_tracks_approved_by',
  })
  approvedByUser: User | null;
}

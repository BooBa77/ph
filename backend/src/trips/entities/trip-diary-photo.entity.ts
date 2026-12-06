import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { TripDiaryEntry } from './trip-diary-entry.entity';
import { Trip } from './trip.entity';
import { MAX_DIARY_PHOTOS } from '../trip-photos.types';

/**
 * Фото записи личного дневника (06.12.2026).
 *
 * Заказчик: «Дневник: несколько фото у записи, до 10. Фото можно добавить
 * и убрать при правке записи; права — только автор записи».
 *
 * - **`id` — UUID с устройства**, как у самой записи. Дневник пишется
 *   без связи, и фото из офлайн-очереди отправляется повторно так же
 *   безопасно, как текст: повторный `PUT` с тем же id ничего не дублирует.
 * - **`position` — слот 0…9**, а не порядок вставки. Позиция выдаётся
 *   один раз и при удалении соседей не сдвигается: иначе отправка фото
 *   из офлайна переставляла бы уже показанные.
 * - **Файл лежит на диске, в базе только URL.** Полноразмерные фото
 *   не храним: клиент и сервер приводят картинку к квадрату 400×400 WebP.
 *
 * Имена ограничений совпадают с миграцией `TripPhotos`: `schema:log`
 * не должен видеть расхождений.
 */
@Entity('trip_diary_photos')
@Index('IDX_trip_diary_photos_entry_position', ['entryId', 'position'])
@Check(
  'chk_trip_diary_photos_position',
  `"position" BETWEEN 0 AND ${MAX_DIARY_PHOTOS - 1}`,
)
export class TripDiaryPhoto {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_diary_photos_trip',
  })
  trip: Trip;

  @Column({ name: 'entry_id', type: 'uuid' })
  entryId: string;

  @ManyToOne(() => TripDiaryEntry, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'entry_id',
    foreignKeyConstraintName: 'FK_trip_diary_photos_entry',
  })
  entry: TripDiaryEntry;

  /** Публичный URL файла в томе `ph_uploads`. */
  @Column({ type: 'text' })
  url: string;

  /** Слот 0…9. При удалении соседей не пересчитывается. */
  @Column({ type: 'smallint' })
  position: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

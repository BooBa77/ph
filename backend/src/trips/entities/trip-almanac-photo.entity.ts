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

import { TripAlmanacEntry } from './trip-almanac-entry.entity';
import { Trip } from './trip.entity';
import { User } from '../../users/entities/user.entity';
import { Photo } from '../../storage/entities/photo.entity';
import { MAX_DIARY_PHOTOS } from '../trip-photos.types';

/**
 * Фото воспоминания Альманаха (12.12.2026).
 *
 * Владелец после живой проверки «Итогов похода»: воспоминание — рассказ,
 * и фотографии в нём нужны. Решение 06.12.2026 «фото записей убраны»
 * относилось к дневниковым строкам: у них фото остаются личными
 * (`trip_diary_photos`), а в Альманахе текст. У воспоминания фото свои.
 *
 * - **`id` — UUID с устройства**, как у дневниковых фото: повторная загрузка
 *   идемпотентна, имя файла совпадает с id.
 * - **`position` 0…9** — слот в сетке под рассказом; порядок задаёт сервер,
 *   а не текст. `UNIQUE (entry_id, position)` держит слоты базой.
 * - **`userId` — автор воспоминания.** Общий лимит «10 изображений
 *   на человека на поход» считается по этой таблице вместе с
 *   `trip_diary_photos`.
 * - **`entryId` — каскад от воспоминания**: удалили строку организатором —
 *   ушли и фото (файлы сервис удаляет после коммита).
 *
 * Имена ограничений совпадают с миграцией `TripAlmanacPhotos`:
 * `schema:log` не должен видеть расхождений.
 */
@Entity('trip_almanac_photos')
@Index('UQ_trip_almanac_photos_entry_position', ['entryId', 'position'], {
  unique: true,
})
@Index('IDX_trip_almanac_photos_trip_user', ['tripId', 'userId'])
@Index('IDX_trip_almanac_photos_photo', ['photoId'])
@Check(
  'chk_trip_almanac_photos_position',
  `"position" BETWEEN 0 AND ${MAX_DIARY_PHOTOS - 1}`,
)
export class TripAlmanacPhoto {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_almanac_photos_trip',
  })
  trip: Trip;

  @Column({ name: 'entry_id', type: 'uuid' })
  entryId: string;

  @ManyToOne(() => TripAlmanacEntry, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'entry_id',
    foreignKeyConstraintName: 'FK_trip_almanac_photos_entry',
  })
  entry: TripAlmanacEntry;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_almanac_photos_user',
  })
  user: User;

  /** Ссылка на общий фотосклад; URL живёт в `photos`. */
  @Column({ name: 'photo_id', type: 'uuid' })
  photoId: string;

  @ManyToOne(() => Photo, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_trip_almanac_photos_photo',
  })
  photo: Photo;

  /** Слот сетки 0…9; выдаётся первым свободным. */
  @Column({ type: 'smallint' })
  position: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

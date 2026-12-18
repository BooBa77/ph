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
import { User } from '../../users/entities/user.entity';
import { Photo } from '../../storage/entities/photo.entity';
import { MAX_DIARY_PHOTOS } from '../trip-photos.types';

/**
 * Фото записи личного дневника (06.12.2026, переработано 07.12.2026).
 *
 * Заказчик после выкатки: «фото — часть текста записи, а не отдельная
 * сетка». Поэтому строка больше не описывает сетку под записью: она
 * помнит, что фото автора существует, и к какой записи оно привязано.
 * Порядок задаёт текст (`![alt](url)` на своём месте), а `position`
 * остался служебным слотом 0…9 — по нему ничего не сортируется, но CHECK
 * схемы (миграция 124) его требует.
 *
 * - **`id` — UUID с устройства**, как у самой записи. Дневник пишется
 *   без связи, и фото из офлайн-очереди отправляется повторно так же
 *   безопасно, как текст: повторный `PUT` с тем же id ничего не дублирует.
 * - **`entryId = NULL` — фото загружено, но записи ещё нет.** Так фото
 *   вставляется в новую запись до нажатия «Записать»: файл уже на диске,
 *   привязка — при сохранении текста.
 * - **`userId` — автор фото.** Лимит считается «10 на участника похода
 *   по всем его записям», поэтому автор нужен ещё до привязки.
 * - **Файл лежит на диске, в базе только URL.** Полноразмерные фото
 *   не храним: клиент и сервер приводят картинку к квадрату 400×400 WebP.
 *
 * Имена ограничений совпадают с миграциями `TripPhotos` и
 * `TripDiaryPhotosInline`: `schema:log` не должен видеть расхождений.
 */
@Entity('trip_diary_photos')
@Index('IDX_trip_diary_photos_entry_position', ['entryId', 'position'])
@Index('IDX_trip_diary_photos_photo', ['photoId'])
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

  /** `NULL` — фото загружено, но к записи ещё не привязано. */
  @Column({ name: 'entry_id', type: 'uuid', nullable: true })
  entryId: string | null;

  /**
   * Запись, для которой фото загрузили до её появления.
   *
   * Нужна, потому что новый адрес общего склада не содержит id записи:
   * без неё черновик нельзя отличить от фото для другой записи того же
   * автора. После привязки очищается.
   */
  @Column({ name: 'draft_entry_id', type: 'uuid', nullable: true })
  draftEntryId: string | null;

  @ManyToOne(() => TripDiaryEntry, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'entry_id',
    foreignKeyConstraintName: 'FK_trip_diary_photos_entry',
  })
  entry: TripDiaryEntry | null;

  /** Автор фото: по нему считается лимит «10 на участника похода». */
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_diary_photos_user',
  })
  user: User;

  /** Ссылка на общий фотосклад; URL живёт в `photos`. */
  @Column({ name: 'photo_id', type: 'uuid' })
  photoId: string;

  @ManyToOne(() => Photo, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_trip_diary_photos_photo',
  })
  photo: Photo;

  /** Служебный слот 0…9: порядок задаёт текст записи. */
  @Column({ type: 'smallint' })
  position: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

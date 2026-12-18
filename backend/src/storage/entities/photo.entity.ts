import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

/**
 * Общий фотосклад (18.12.2026, миграция 141).
 *
 * Одна строка — один постоянный файл 400×400 WebP. Раньше каждый домен
 * заводил свою таблицу (`geo_object_photos`, `trip_diary_photos`,
 * `trip_almanac_photos`, `trip_cover_proposals`) и сам собирал путь.
 * Теперь файл регистрируется здесь, а доменные таблицы хранят только связь
 * с фотографией (`photo_id`): по ним можно получить URL через JOIN.
 *
 * `url` — публичный адрес раздачи. Старые адреса не меняются: миграция
 * переносит их как есть, поэтому уже записанные в дневниках и карточках
 * ссылки продолжают работать. Новые файлы ложатся в общий каталог
 * `<uploads>/photos/<uuid>.webp`.
 *
 * Аватарки сюда не входят: у них свой каталог, свой сервис и своя
 * обработка. Аудио/видео в постоянном фотоскладе не хранятся.
 */
@Entity('photos')
@Unique('UQ_photos_url', ['url'])
export class Photo {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  url: string;

  /** Кто загрузил; `NULL` у перенесённых записей без известного автора. */
  @Column({ name: 'uploaded_by_user_id', type: 'uuid', nullable: true })
  uploadedByUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'uploaded_by_user_id',
    foreignKeyConstraintName: 'FK_photos_user',
  })
  uploadedBy: User | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

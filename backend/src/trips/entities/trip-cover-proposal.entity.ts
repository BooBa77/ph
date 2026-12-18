import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { Trip } from './trip.entity';
import { User } from '../../users/entities/user.entity';
import { Photo } from '../../storage/entities/photo.entity';

/**
 * Предложение обложки похода (12.12.2026).
 *
 * Владелец: предлагать фото может любой участник, кроме отказавшегося
 * и приглашённого (приглашённый — гость), а выбирает одно автор похода.
 * Предложение живёт до выбора: `chosen_at` помечает победителя, остальные
 * строки удаляются в той же транзакции, а `trips.photo_url` получает URL
 * выбранного.
 *
 * `id` — UUID с устройства: повторная отправка того же фото идемпотентна.
 * Файл лежит в томе `ph_uploads`, в базе только URL.
 */
@Entity('trip_cover_proposals')
@Index('IDX_trip_cover_proposals_trip', ['tripId'])
@Index('IDX_trip_cover_proposals_photo', ['photoId'])
export class TripCoverProposal {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_cover_proposals_trip',
  })
  trip: Trip;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_cover_proposals_user',
  })
  user: User;

  /** Ссылка на общий фотосклад; URL живёт в `photos`. */
  @Column({ name: 'photo_id', type: 'uuid' })
  photoId: string;

  @ManyToOne(() => Photo, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_trip_cover_proposals_photo',
  })
  photo: Photo;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /** Когда предложение стало обложкой; `null` — ещё не выбрано. */
  @Column({ name: 'chosen_at', type: 'timestamptz', nullable: true })
  chosenAt: Date | null;
}

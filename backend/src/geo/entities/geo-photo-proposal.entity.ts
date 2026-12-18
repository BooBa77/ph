import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { Photo } from '../../storage/entities/photo.entity';
import { User } from '../../users/entities/user.entity';
import { GeoFeature } from './geo-feature.entity';

/**
 * Предложение нового фото гео-объекта (18.12.2026, миграция 145).
 *
 * Пользователь загружает одно фото; в чат ложится сообщение «предложил
 * новое фото», а строка хранит связь с этим сообщением и фото. При выборе
 * топографом фото объекта заменяется, сообщение меняется на «заменил фото»;
 * при отказе удаляются и сообщение, и предложение, и само фото. Поэтому
 * строки живут только до решения — истории предложений нет.
 */
@Entity('geo_photo_proposals')
@Unique('UQ_geo_photo_proposals_message', ['messageId'])
@Index('IDX_geo_photo_proposals_object', ['geoObjectId'])
@Index('IDX_geo_photo_proposals_author', ['authorUserId'])
export class GeoPhotoProposal {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'geo_object_id', type: 'bigint' })
  geoObjectId: string;

  @ManyToOne(() => GeoFeature, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'geo_object_id',
    foreignKeyConstraintName: 'FK_geo_photo_proposals_object',
  })
  geoObject: GeoFeature;

  @Column({ name: 'message_id', type: 'bigint' })
  messageId: string;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_geo_photo_proposals_author',
  })
  author: User;

  @Column({ name: 'photo_id', type: 'uuid' })
  photoId: string;

  @ManyToOne(() => Photo, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_geo_photo_proposals_photo',
  })
  photo: Photo;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

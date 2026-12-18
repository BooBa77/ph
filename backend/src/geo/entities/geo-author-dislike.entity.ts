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

import { User } from '../../users/entities/user.entity';

/**
 * Дизлайк автора гео-объекта (18.12.2026, миграция 145).
 *
 * Топограф при отклонении объекта отвечает, адекватный автор или конченый;
 * ответ «конченый» добавляет одну строку. `geo_object_id` уникален, поэтому
 * один отклонённый объект не даёт двух дизлайков. Внешнего ключа на
 * `geo_objects` нет: объект удаляется в том же действии, а id остаётся для
 * разбора. Сумма строк на автора — накопительный счётчик; на 38-м дизлайке
 * включаются запреты и уведомляется админ сайта.
 */
@Entity('geo_author_dislikes')
@Unique('UQ_geo_author_dislikes_object', ['geoObjectId'])
@Index('IDX_geo_author_dislikes_author', ['authorUserId'])
export class GeoAuthorDislike {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_geo_author_dislikes_author',
  })
  author: User;

  @Column({ name: 'geo_object_id', type: 'bigint' })
  geoObjectId: string;

  @Column({ name: 'topographer_user_id', type: 'uuid' })
  topographerUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'topographer_user_id',
    foreignKeyConstraintName: 'FK_geo_author_dislikes_topographer',
  })
  topographer: User;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

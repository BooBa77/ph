import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

/**
 * Кастомная группа контактов (30.11.2026).
 *
 * Заказчик: «Добавляем функционал создания/редактирования/удаления
 * кастомных групп. Ничего сложного — наименование группы, добавление/
 * удаление участников. Родню пропускаем».
 *
 * Группа **личная**: `owner_user_id` — её владелец, и чужую группу не видно
 * и не править (в сервисе — 404, как у чужого шаблона фильтра). Состав —
 * в `contact_group_members`.
 *
 * Имя уникально у владельца: в базе стоит обычный уникальный индекс
 * `(owner_user_id, name)`, а «Группа» и «группа» сервис считает одним
 * именем через `lower(name)`. Функциональный индекс в сущности TypeORM
 * не описывается, и `schema:log` ругался бы на него как на лишний.
 */
@Entity('contact_groups')
@Index('UQ_contact_groups_owner_name', ['ownerUserId', 'name'], { unique: true })
export class ContactGroup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'FK_contact_groups_owner',
  })
  owner: User;
}

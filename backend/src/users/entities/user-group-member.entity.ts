import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { User } from './user.entity';
import { UserGroup } from './user-group.entity';

/**
 * Членство в группе пользователей (05.12.2026).
 *
 * Составной первичный ключ «группа + человек» не даёт добавить одного
 * человека дважды — повторное добавление не ошибка, а «уже есть».
 * `ON DELETE CASCADE` и на группу, и на пользователя: удаление человека
 * (в проекте — мягкое, но строку могут убрать) не должно оставлять
 * висячее членство.
 */
@Entity('user_group_members')
@Index('IDX_user_group_members_user', ['userId'])
export class UserGroupMember {
  @PrimaryColumn({ name: 'group_code', type: 'varchar', length: 30 })
  groupCode: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @CreateDateColumn({ name: 'added_at', type: 'timestamptz' })
  addedAt: Date;

  @ManyToOne(() => UserGroup, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'group_code',
    foreignKeyConstraintName: 'FK_user_group_members_group',
  })
  group: UserGroup;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_user_group_members_user',
  })
  user: User;
}

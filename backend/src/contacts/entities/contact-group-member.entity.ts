import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { ContactGroup } from './contact-group.entity';

/**
 * Человек в кастомной группе контактов (30.11.2026).
 *
 * Состав — обычная пара «группа + человек». `added_at` нужен порядку:
 * внутри группы люди идут в том порядке, в каком их добавили, а не
 * по алфавиту — так человек видит, кого добавил последним.
 *
 * `user_id` ссылается на `users`, а не на участие в походе: в группу
 * попадают люди, с которыми можно связаться, независимо от походов.
 * Физическое удаление человека уносит и строку состава (`CASCADE`).
 */
@Entity('contact_group_members')
@Index('IDX_contact_group_members_user', ['userId'])
export class ContactGroupMember {
  @PrimaryColumn({ name: 'group_id', type: 'uuid' })
  groupId: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @CreateDateColumn({ name: 'added_at', type: 'timestamptz' })
  addedAt: Date;

  @ManyToOne(() => ContactGroup, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'group_id',
    foreignKeyConstraintName: 'FK_contact_group_members_group',
  })
  group: ContactGroup;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_contact_group_members_user',
  })
  user: User;
}

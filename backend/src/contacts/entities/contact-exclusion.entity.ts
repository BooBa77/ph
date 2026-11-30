import {
  Check,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

/**
 * Кого человек исключил из «Одногруппников» (30.11.2026).
 *
 * Заказчик: «В эту группу нельзя добавлять вручную, но можно исключить.
 * И если исключить кого-то, а потом сходить с ним в поход, он опять
 * добавится».
 *
 * Поэтому хранится **только исключение и его время**: список одногруппников
 * считается из походов, а эта строка вычитает из него одного человека,
 * пока у пары нет общего завершённого похода позже `created_at`. Новая
 * совместная походная жизнь отметку не удаляет — она перестаёт действовать
 * сама (`contacts.service.ts`, запрос одногруппников).
 *
 * `owner_user_id` и `user_id` — обе стороны с `CASCADE`: исключение не
 * имеет смысла без человека, а физическое удаление тестовой строки не
 * должно оставлять висяк. Себя исключить нельзя — правило базы
 * `chk_contact_exclusions_self` и проверка сервиса.
 */
@Entity('contact_exclusions')
@Check('chk_contact_exclusions_self', `"owner_user_id" <> "user_id"`)
export class ContactExclusion {
  @PrimaryColumn({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'FK_contact_exclusions_owner',
  })
  owner: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_contact_exclusions_user',
  })
  user: User;
}

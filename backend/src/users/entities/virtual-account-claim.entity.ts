import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { User } from './user.entity';
import { MessageAction } from '../../trips/entities/message-action.entity';

/**
 * «Завёл аккаунт» — запрос на передачу истории человека без аккаунта
 * настоящему аккаунту (30.11.2026).
 *
 * Заказчик: «Люди без аккаунта могут завести свой аккаунт. И нам нужно
 * сопоставить эти аккаунты, передать историю нашего виртуального аккаунта
 * в реальный… в плашке этого аккаунта добавить текстовую ссылку „Завёл
 * аккаунт“… ему отправляется в личку запрос… В случае подтверждения
 * сканируются все походы пользователя и в них виртуальный участник
 * заменяется на реального».
 *
 * ## Зачем отдельная строка, а не одно сообщение
 *
 * Ответ на запрос живёт в `message_actions` (кнопки «ОК» / «Не знаю
 * такого»), а связь «виртуальный → настоящий» нужна после ответа: по ней
 * находится, кого сливать, когда адресат нажал «ОК». В `message_actions`
 * для этого пришлось бы разбирать `payload`, а состояние запроса (ждёт /
 * принят / отклонён) — это не состояние кнопки.
 *
 * ## Один активный запрос на человека
 *
 * Частичный уникальный индекс `(virtual_user_id) WHERE state = 'pending'`
 * не даёт отправить два запроса по одной записи: второй ответ слил бы
 * историю дважды. После отказа запрос можно отправить снова — другому
 * аккаунту или тому же: `declined` в индекс не входит.
 */
@Entity('virtual_account_claims')
@Index('IDX_virtual_account_claims_owner', ['ownerUserId', 'state'])
@Index('IDX_virtual_account_claims_target', ['targetUserId', 'state'])
@Index('UQ_virtual_account_claims_pending', ['virtualUserId'], {
  unique: true,
  where: `"state" = 'pending'`,
})
@Check(
  'chk_virtual_account_claims_state',
  `"state" IN ('pending', 'accepted', 'declined')`,
)
@Check(
  'chk_virtual_account_claims_people',
  `"owner_user_id" <> "virtual_user_id"
     AND "owner_user_id" <> "target_user_id"
     AND "virtual_user_id" <> "target_user_id"`,
)
export class VirtualAccountClaim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Кто управлял виртуальной записью — он и отправляет запрос. */
  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  /** Человек без аккаунта, историю которого передаём. */
  @Column({ name: 'virtual_user_id', type: 'uuid' })
  virtualUserId: string;

  /** Настоящий аккаунт, которому предлагают принять историю. */
  @Column({ name: 'target_user_id', type: 'uuid' })
  targetUserId: string;

  /**
   * Сообщение с кнопками в личном диалоге.
   *
   * `ON DELETE SET NULL` в базе: сообщение и действие могут исчезнуть
   * (их удаляет человек или уборка переписки), а строка запроса остаётся —
   * по ней видно, что запрос был.
   */
  @Column({ name: 'action_id', type: 'bigint', nullable: true })
  actionId: string | null;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  state: 'pending' | 'accepted' | 'declined';

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'FK_virtual_account_claims_owner',
  })
  owner: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'virtual_user_id',
    foreignKeyConstraintName: 'FK_virtual_account_claims_virtual',
  })
  virtualUser: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'target_user_id',
    foreignKeyConstraintName: 'FK_virtual_account_claims_target',
  })
  target: User;

  @ManyToOne(() => MessageAction, { onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'action_id',
    foreignKeyConstraintName: 'FK_virtual_account_claims_action',
  })
  action: MessageAction | null;
}

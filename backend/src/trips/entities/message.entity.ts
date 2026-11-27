import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { Conversation } from './conversation.entity';
import { MessageAction } from './message-action.entity';
import type { SystemChatData } from '../trip.types';

/**
 * Сообщение диалога — походного чата или личного, без разницы.
 *
 * `sender_id IS NULL` — **системное сообщение**, и отдельного флага
 * `is_system` для этого нет: само отсутствие автора уже всё говорит,
 * а флаг пришлось бы держать согласованным с `sender_id`. Приложение
 * рендерит такие сообщения особым стилем.
 *
 * Системные сообщения — это история событий: заявки и их отклонение
 * в гостевом чате, отказы, отзывы приглашений и смены статусов в чате
 * участников, «Алиса подтвердила перевод» в личных денежных делах. Поэтому
 * у `trip_membership_requests` нет статуса — его роль играет переписка.
 *
 * `body` — markdown (GFM) с обязательным санитайзом при рендере: XSS
 * здесь был бы не теоретическим — сообщения видны другим людям. Санитайз
 * делается на рендере, в базе лежит исходный текст.
 *
 * Составной индекс `(conversation_id, created_at)` — это порядок выдачи
 * сообщений, он же курсор для подгрузки истории. Он же покрывает выборку
 * «последнее сообщение диалога».
 */
@Entity('messages')
@Index('IDX_messages_conversation_created', ['conversationId', 'createdAt'])
export class Message {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'conversation_id', type: 'bigint' })
  conversationId: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id', foreignKeyConstraintName: 'FK_messages_conversation' })
  conversation: Conversation;

  @Column({ name: 'sender_id', type: 'uuid', nullable: true })
  senderId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'sender_id', foreignKeyConstraintName: 'FK_messages_sender' })
  sender: User | null;

  /**
   * Действие, которое показывает это сообщение.
   *
   * Одно действие может стоять на двух сообщениях (чат похода + личное
   * получателю), поэтому состояние живёт в `message_actions`, а сообщение
   * лишь ссылается на него. Кнопки рисуются только там, где ссылка есть,
   * и только адресату — проверка на сервере, а не в шаблоне.
   */
  @Column({ name: 'action_id', type: 'bigint', nullable: true })
  actionId: string | null;

  @ManyToOne(() => MessageAction, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'action_id',
    foreignKeyConstraintName: 'FK_messages_action',
  })
  action: MessageAction | null;

  @Column({ type: 'text' })
  body: string;

  /**
   * Вид системного события (28.11.2026).
   *
   * `NULL` у обычных сообщений и у старых системных строк, написанных до
   * появления структуры. По нему чат понимает, что имя в тексте — ссылка,
   * а `invite` ищется, чтобы дописать список приглашённых в ту же запись.
   */
  @Column({ name: 'system_kind', type: 'text', nullable: true })
  systemKind: string | null;

  /**
   * Снимок системного сообщения: люди, actor и куски текста.
   *
   * `body` остаётся читаемым текстом, а здесь лежит то, из чего чат рисует
   * кликабельные имена с аватарками. Снимок, а не ссылка на профиль:
   * история должна читаться и после смены имени.
   */
  @Column({ name: 'system_data', type: 'jsonb', nullable: true })
  systemData: SystemChatData | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /**
   * Когда сообщение правил его автор (25.11.2026).
   *
   * `NULL` — автор реплику не менял, в том числе у только что созданной
   * строки. Время ставится в `editMessageIn` вместе с `body`; `created_at`
   * и порядок по `id` при этом не трогаются: сообщение остаётся на своём
   * месте в переписке, меняется только пометка «изменено».
   *
   * Системные строки (`sender_id IS NULL`) и текст уведомления о переводе,
   * который переписывает автосогласие через 72 часа, `edited_at` не
   * получают: это не правка автора, а действие системы.
   */
  @Column({ name: 'edited_at', type: 'timestamptz', nullable: true })
  editedAt: Date | null;
}

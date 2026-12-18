import {
  Check,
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
import { GeoFeature } from '../../geo/entities/geo-feature.entity';
import { Conversation } from './conversation.entity';
import { TripCompensation } from './trip-compensation.entity';
import { Trip } from './trip.entity';

/**
 * Виды уведомлений (26.11.2026, §2.2 `topics/notifications.md`).
 *
 * Двадцать один вид походов плюс `direct_chat` — личная переписка, которая
 * в секции похода не попадает. `kind` без CHECK в базе? Нет — здесь CHECK
 * есть: вид уведомления определяет и секцию, и набор кнопок, и клиент
 * не должен получать незнакомый вид молча. Новый вид — строка в этом
 * списке и миграция на CHECK, это осознанный шаг.
 *
 * **Легаси переведён миграцией 103.** `almanac` стал `almanac_changed`,
 * `trip_finance` о залоге — `trip_deposit`, старые групповые
 * `trip_finance` о расходах удалены. `payment_request` остался тем же
 * кодом, но с 26.11.2026 он снова **адресный**: получатели — должники,
 * которым организатор напоминает об оплате. `participant_request`
 * (28.11.2026) — заявка на участие: получатели — организаторы, кнопки
 * «Принять», «Чат», «Отклонить».
 */
export const NOTIFICATION_KINDS = [
  'money_transfer',
  'trip_dates',
  'trip_cancelled',
  'trip_goal',
  'trip_route',
  'payment_request',
  'trip_deposit',
  'participant_joined',
  'participant_left',
  'participant_request',
  'trip_invite',
  'invite_declined',
  'transfer_seat',
  'transfer_lost',
  'transfer_changed',
  'tent_lost',
  'meals_layout',
  'meals_purchase',
  'role_assigned',
  'role_removed',
  'trip_expense',
  'almanac_created',
  'almanac_changed',
  'trip_chat',
  'direct_chat',
  // Приёмка треков (15.12.2026): проверка топографами, чат и удаление.
  'geo_track_review',
  'geo_track_approved',
  'geo_track_rejected',
  'geo_track_delete_request',
  'geo_track_delete_requested',
  'geo_track_deleted',
  'geo_track_delete_declined',
  'geo_track_delete_expired',
  // «Обратить внимание» в чате трека (16.12.2026): карточка в общей секции
  // geo, обновляется по ключу получатель+трек, а не плодит дубли.
  'geo_track_attention',
  // Загадка разгадана: первое сообщение в чате загадки (18.12.2026).
  'geo_riddle_solved',
  // Флаг <!> на утверждённом объекте: сообщение топографам (18.12.2026).
  'geo_track_mismatch',
  // Порог 38 км: автор стал топографом, сообщение ему (18.12.2026).
  'geo_topographer_promoted',
  // Предложение нового фото объекта — трём случайным топографам (18.12.2026).
  'geo_photo_proposal',
  // Автор получил 38 дизлайков — админу сайта по вопросу членства (18.12.2026).
  'geo_author_banned',
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * Почему денежное уведомление ушло в архив.
 *
 * «ОК» сюда не относится: чат и альманах закрываются **удалением** без
 * архива, поэтому причина есть только у денег. `confirmed` — подтвердил
 * человек, `expired72` — сработало автосогласие, `paid` — долг закрыт
 * оплатой (запрос платежа).
 */
export const ARCHIVE_REASONS = ['confirmed', 'expired72', 'paid'] as const;

export type ArchiveReason = (typeof ARCHIVE_REASONS)[number];

/**
 * Уведомление — **не сообщение** (24.11.2026).
 *
 * Заказчик пересмотрел правую колонку: там должны быть уведомления, а не
 * лента диалогов. Уведомление создаёт только система; у него есть тип,
 * заголовок, текст и свой набор кнопок. Личное сообщение уведомлением
 * не является, но новое сообщение в чате порождает карточку «об этом чате».
 *
 * **Почему отдельная таблица, а не `messages`.** У сообщения автор, у
 * уведомления — тип и кнопки; у сообщения есть история и листание, у
 * карточки — состояние «активно / закрыто / в архиве». Смешать их значило
 * бы добавить в `messages` полдесятка колонок, которые к переписке
 * не относятся, и продолжать считать уведомления сообщениями в счётчиках.
 * Поэтому `messages` не меняется вовсе (§14.1 п.6 решения заказчика).
 *
 * **Дедупликация — ключом.** Одно и то же — одна карточка: новое сообщение
 * обновляет существующую, второй не заводит. Ключи — §2.3
 * `topics/notifications.md`: `trip_chat:<диалог>`, `money_transfer:<перевод>`,
 * `payment_request:<поход>:<человек>`, `trip_deposit:<поход>`,
 * `almanac_changed:<поход>`. Уникальность — `(recipient_user_id, dedup_key)`:
 * у двух получателей один перевод — две карточки, и это правильно.
 *
 * **Закрытие и архив — разные вещи.** «ОК» у чата и альманаха удаляет
 * строку: истории не нужно, следующее сообщение создаст карточку заново.
 * Деньги удалять нельзя: заказчик подтвердил, что они хранятся в архиве
 * (`archived_at` + причина), даже когда экрана архива ещё нет.
 *
 * **Ссылки — колонками, а не jsonb.** По ним идут выборки («закрыть
 * уведомление диалога», «архивировать перевод»), и jsonb-путь в WHERE
 * означал бы скан таблицы на каждое действие. `ON DELETE CASCADE`:
 * ушёл диалог или удалили отменённый перевод — карточке жить не с чем.
 */
@Entity('notifications')
@Index('UQ_notifications_recipient_dedup', ['recipientUserId', 'dedupKey'], {
  unique: true,
})
@Index('IDX_notifications_recipient_active', ['recipientUserId', 'archivedAt'])
@Index('IDX_notifications_geo_object', ['geoObjectId'])
@Check(
  'chk_notifications_kind',
  `"kind" IN ('money_transfer', 'trip_dates', 'trip_cancelled', 'trip_goal',
    'trip_route', 'payment_request', 'trip_deposit', 'participant_joined',
    'participant_left', 'participant_request', 'trip_invite',
    'invite_declined', 'transfer_seat', 'transfer_lost', 'transfer_changed',
    'tent_lost', 'meals_layout', 'meals_purchase', 'role_assigned',
    'role_removed', 'trip_expense', 'almanac_created', 'almanac_changed',
    'trip_chat', 'direct_chat', 'geo_track_review', 'geo_track_approved',
    'geo_track_rejected', 'geo_track_delete_request',
    'geo_track_delete_requested', 'geo_track_deleted',
    'geo_track_delete_declined', 'geo_track_delete_expired',
    'geo_track_attention', 'geo_riddle_solved', 'geo_track_mismatch',
    'geo_topographer_promoted', 'geo_photo_proposal',
    'geo_author_banned')`,
)
@Check(
  'chk_notifications_archive',
  `("archived_at" IS NULL) = ("archived_reason" IS NULL)
   AND ("archived_reason" IS NULL OR "archived_reason" IN ('confirmed', 'expired72', 'paid'))`,
)
export class Notification {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /** Кому показывать карточку. Уведомление видит только получатель. */
  @Column({ name: 'recipient_user_id', type: 'uuid' })
  recipientUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'recipient_user_id',
    foreignKeyConstraintName: 'FK_notifications_recipient',
  })
  recipientUser: User;

  @Column({ type: 'varchar', length: 30 })
  kind: NotificationKind;

  /** Заголовок карточки: «Денежный перевод», «Чат табора «…»». */
  @Column({ type: 'varchar', length: 200 })
  title: string;

  /** Текст карточки; у чатов — последнее сообщение, обрезанное до 300. */
  @Column({ type: 'text' })
  body: string;

  /**
   * Анонс свёрнутой карточки (26.11.2026, §1.4 `topics/notifications.md`).
   *
   * Отдельное поле, потому что для половины новых видов анонс — не начало
   * содержимого: «Увы и ах (((» против «По объективным причинам поход
   * отменяется…». У старых строк миграция заполняет его из `body`; там, где
   * тексты совпадают, это нормально (решение заказчика).
   */
  @Column({ type: 'text', default: '' })
  announce: string;

  /** Ключ дедупликации, см. описание класса. */
  @Column({ name: 'dedup_key', type: 'varchar', length: 120 })
  dedupKey: string;

  /**
   * Кандидат, подавший заявку (`participant_request`, 28.11.2026).
   *
   * Кнопки карточки — `POST`/`DELETE /trips/:id/requests/:userId`, а имя
   * и аватарка для содержимого берутся из связанного профиля. У остальных
   * видов `null`.
   */
  @Column({ name: 'subject_user_id', type: 'uuid', nullable: true })
  subjectUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'subject_user_id',
    foreignKeyConstraintName: 'FK_notifications_subject',
  })
  subjectUser: User | null;

  @Column({ name: 'conversation_id', type: 'bigint', nullable: true })
  conversationId: string | null;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'conversation_id',
    foreignKeyConstraintName: 'FK_notifications_conversation',
  })
  conversation: Conversation | null;

  @Column({ name: 'trip_id', type: 'bigint', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_notifications_trip',
  })
  trip: Trip | null;

  /** Трек «Треков и маршрутов» (15.12.2026): ссылка из карточки. */
  @Column({ name: 'geo_object_id', type: 'bigint', nullable: true })
  geoObjectId: string | null;

  @ManyToOne(() => GeoFeature, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'geo_object_id',
    foreignKeyConstraintName: 'FK_notifications_geo_object',
  })
  geoObject: GeoFeature | null;

  /** Перевод, который ждёт подтверждения: за ним стоит компенсация. */
  @Column({ name: 'compensation_id', type: 'bigint', nullable: true })
  compensationId: string | null;

  @ManyToOne(() => TripCompensation, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'compensation_id',
    foreignKeyConstraintName: 'FK_notifications_compensation',
  })
  compensation: TripCompensation | null;

  /**
   * Момент архивации. NULL — карточка активна.
   *
   * Чаты и альманах сюда не попадают: их закрытие — удаление строки,
   * поэтому «архив» есть только у денег (§14.2).
   */
  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  @Column({ name: 'archived_reason', type: 'varchar', length: 20, nullable: true })
  archivedReason: ArchiveReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager, In, IsNull } from 'typeorm';

import { User } from '../users/entities/user.entity';
import type { UserGender } from '../users/gender.types';
import { ConversationEventsService } from './conversation-events.service';
import { MentionPreview } from './mention-preview';
import { Conversation } from './entities/conversation.entity';
import { ConversationMember } from './entities/conversation-member.entity';
import {
  NOTIFICATION_KINDS,
  Notification,
  type ArchiveReason,
  type NotificationKind,
} from './entities/notification.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import { TripParticipantRole } from './entities/trip-participant-role.entity';
import { Role } from './entities/role.entity';
import { Trip } from './entities/trip.entity';
import {
  NOTIFICATION_PREVIEW_CHARS,
  NOTIFICATION_PREVIEW_LIMIT,
  type NotificationDto,
  type NotificationListDto,
  type NotificationPreviewDto,
  type NotificationSectionDto,
  type ReadAllNotificationsResultDto,
} from './dto/notification.dto';
import {
  almanacChangedText,
  almanacCreatedText,
  chatAnnounce,
  depositText,
  mealsLayoutText,
  mealsPurchaseText,
  inviteDeclinedText,
  notificationPriority,
  participantJoinedText,
  participantLeftText,
  participantRequestText,
  paymentRequestText,
  roleAssignedText,
  roleRemovedText,
  tentLostText,
  transferChangedText,
  transferLostText,
  transferSeatText,
  tripCancelledText,
  tripDatesText,
  tripExpenseText,
  tripGoalText,
  tripRouteText,
  tripInviteText,
  type NotificationText,
} from './notification-text';
import { type ParticipantStatus } from './trip.types';
import { returningRows } from './query-rows';
import { tripNameOf } from './trip-name';

/**
 * Денежные виды: только они уходят в архив.
 *
 * «ОК» у `money_transfer` запрещён, у `payment_request` разрешён
 * (26.11.2026, §2.4): перевод меняет состояние только подтверждением
 * или автосогласием, а напоминание об оплате человек вправе закрыть сам.
 */
const MONEY_KINDS: NotificationKind[] = [
  'money_transfer',
  'payment_request',
];

/**
 * Что двойная галочка не трогает (§1.3): деньги к действию.
 *
 * `money_transfer` висит до подтверждения или 72 часов, `payment_request` —
 * до оплаты или собственного «ОК». Остальное удаляется без архива.
 *
 * `participant_request` (28.11.2026) — тоже действие: заявку ещё не
 * разобрали, и «прочитал» не значит «решил». Двойная галочка не должна
 * стирать карточку, по которой ждут ответа кандидату.
 */
const READ_ALL_KEEPS: NotificationKind[] = [
  'money_transfer',
  'payment_request',
  'participant_request',
];

/**
 * Виды уведомлений, которые снимаются при входе в раздел (10.12.2026).
 *
 * «Трансфер» — замечание владельца про него; «Гостевая» — её секция
 * «Альманах» (11.12.2026). Остальные разделы добавятся строкой здесь
 * и вызовом в своём экране: список видов — знание сервера, а не клиента,
 * иначе третья копия правил разошлась бы с `NOTIFICATION_KINDS`.
 */
const SECTION_NOTIFICATION_KINDS: Readonly<Record<string, readonly NotificationKind[]>> = {
  transfer: ['transfer_changed', 'transfer_lost', 'transfer_seat'],
  /**
   * «Гостевая»: альманах — её секция (11.12.2026). Тому, кто смотрит
   * раскрытый альманах, карточки «создан»/«изменён» не нужны: он видит
   * изменения своими глазами. У остальных карточки остаются.
   */
  guest: ['almanac_created', 'almanac_changed'],
};

/**
 * Активный состав (§4.1): `going`, `maybe`, `helping`.
 *
 * `invited` — ещё не участник, а приглашение, `declined` — уже не
 * участник. Ни те, ни другие уведомлений похода не получают; ушедшему
 * остаются только переводы (§4.4).
 */
const ACTIVE_STATUSES: ParticipantStatus[] = ['going', 'maybe', 'helping'];

/** Ключ карточки о залоге: одна на поход (§2.3). */
function tripDepositKey(tripId: string): string {
  return `trip_deposit:${tripId}`;
}

/** Получатели без повторов: один человек — одна карточка. */
function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** Виды приёмки треков «Треки и маршруты» (15.12.2026). */
const GEO_TRACK_KINDS: readonly NotificationKind[] = [
  'geo_track_review',
  'geo_track_approved',
  'geo_track_rejected',
  'geo_track_delete_request',
  'geo_track_delete_requested',
  'geo_track_deleted',
  'geo_track_delete_declined',
  'geo_track_delete_expired',
  'geo_track_attention',
  // Загадка разгадана: первое сообщение в чате загадки (18.12.2026).
  'geo_riddle_solved',
  // Флаг <!> на утверждённом объекте (18.12.2026).
  'geo_track_mismatch',
  // Автор достиг 38 км одобренных треков и стал топографом (18.12.2026).
  'geo_topographer_promoted',
  // Предложение нового фото объекта (18.12.2026, шаг 6).
  'geo_photo_proposal',
  // Автор набрал 38 дизлайков — админу сайта по вопросу членства (шаг 6).
  'geo_author_banned',
];

/**
 * Виды, которые вместе с приёмкой образуют «активный комплект» по объекту.
 *
 * На объект одновременно допускается один такой комплект: пока по нему
 * висят карточки приёмки, <!> или запроса удаления, новые не создаются.
 * «Обратить внимание» тоже считается занятым комплектом — пользователь
 * уже позвал топографов к этому объекту. Сюда же добавится вид предложения
 * фото, когда появится в шаге 6.
 */
const GEO_ACTIVE_KIT_KINDS: readonly NotificationKind[] = [
  'geo_track_review',
  'geo_track_attention',
  'geo_track_mismatch',
  'geo_track_delete_request',
  // Предложение фото (18.12.2026): пока по объекту висит хоть одна такая
  // карточка, следующий комплект не создаётся — как у приёмки и <!>.
  'geo_photo_proposal',
];

function isGeoTrackKind(kind: NotificationKind): boolean {
  return GEO_TRACK_KINDS.includes(kind);
}

/** Виды чатов: их карточки показывают последние сообщения и непрочитанное. */
const CHAT_KINDS: NotificationKind[] = ['trip_chat', 'direct_chat'];

/**
 * Подписи чатов похода — те же, что в интерфейсе (`frontend/src/types/trips.ts`).
 *
 * Копия на бэкенде появилась осознанно: заголовок карточки хранится
 * в `notifications.title` (этого требует §14.1), и собирать его должен
 * сервер. Общего пакета у фронта и бэка нет, а тянуть сюда весь список
 * вкладок ради восьми строк было бы хуже, чем сверить две таблицы при
 * добавлении чата.
 */
const CHAT_TITLES: Record<string, string> = {
  trip_guest: 'Гостевой чат',
  trip_members: 'Чат участников',
  trip_meals: 'Чат питания',
  trip_transfer: 'Чат трансфера',
  trip_route: 'Чат табора',
  trip_gear: 'Чат снаряжения',
  trip_first_aid: 'Чат аптечки',
  trip_finance: 'Чат бухгалтерии',
};

/** Текст карточки чата: одна строка не длиннее 300 символов (§14.2). */
export function previewText(body: string): string {
  const trimmed = body.trim();
  return trimmed.length > NOTIFICATION_PREVIEW_CHARS
    ? `${trimmed.slice(0, NOTIFICATION_PREVIEW_CHARS)}…`
    : trimmed;
}

/**
 * Заголовок карточки чата похода: «Чат табора», без имени похода
 * (09.12.2026, замечание владельца).
 *
 * Раньше было «Чат табора «Хамар-Дабан»»: имя похода в заголовке карточки
 * дублировало секцию, в которой карточка и так лежит, и на узкой колонке
 * строка обрывалась на имени. Поход называет **секция** панели, а карточка —
 * только чат; так же подписаны разделы в `types/trips.ts`.
 */
export function tripChatTitle(kind: string): string {
  return CHAT_TITLES[kind] ?? 'Чат похода';
}

/** Что кладём в `notifications` одной строкой. */
interface NotificationInsert {
  recipientUserId: string;
  kind: NotificationKind;
  title: string;
  announce: string;
  body: string;
  dedupKey: string;
  conversationId?: string | null;
  tripId?: string | null;
  compensationId?: string | null;
  subjectUserId?: string | null;
  /** Трек «Треков и маршрутов»: ссылка из карточки (15.12.2026). */
  geoObjectId?: string | null;
}

/**
 * Уведомления правой панели (24.11.2026, §14 `topics/messages.md`).
 *
 * **Что здесь есть.** Двадцать видов походов и личный чат, секции по
 * походам, дедупликация ключом, закрытие без архива и архив денежных.
 * Создание разбросано по владельцам событий (деньги — `TripFinanceService`,
 * залог — `TripsService`, альманах — `trip-almanac-notify`, чаты —
 * `ConversationsService` и `TripsService`), потому что только они
 * знают контекст: имя похода, собеседника, текст перевода. Собирает
 * строки и решает, кому их видно, — этот сервис.
 *
 * **Аудитории.** §4 `topics/notifications.md`: получатели групповых
 * карточек — активный состав (`going`, `maybe`, `helping`) без людей без
 * аккаунта; автор действия исключён всегда, виртуальный автор — вместе
 * с ведущим; личное уведомление виртуальному уходит его ведущему.
 * Правила живут в `tripAudience` и `personalRecipientUserId`, чтобы
 * сервисы-владельцы не собирали состав каждый по-своему.
 *
 * **Почему создание принимает `EntityManager`.** Деньги и альманах пишут
 * уведомление в той же транзакции, что и само событие: карточка не должна
 * появиться, если перевод откатился. Транзакционные методы здесь
 * (`notifyMoneyTransfer`, `notifyPaymentRequest`, `upsertAlmanac`,
 * `archiveCompensation`, `archivePaymentRequestsFor`) менеджер получают
 * снаружи, а кадр в поток шлёт вызывающий **после COMMIT**.
 *
 * **Почему чат — отдельный метод без менеджера.** Сообщение уже вставлено
 * (`sendMessage` не транзакционный), и второй транзакции ради карточки
 * не нужно: дедупликация держится уникальным индексом, а не проверкой
 * «прочитай и вставь». Поэтому `notifyChatMessage` сама берёт менеджер,
 * пишет и сейчас же шлёт кадр.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly events: ConversationEventsService,
  ) {}

  /**
   * Секции походов, «Сообщения» и счётчики (26.11.2026, §6).
   *
   * Отдаются только **активные** уведомления: архив в панель не попадает,
   * экрана архива в этом шаге нет (§2.4). Счётчик секции — число активных
   * карточек, а не непрочитанные сообщения: пять сообщений в чате —
   * одна карточка.
   *
   * **Порядок задаёт сервер.** Секции — по дате похода (§1.1): идущие
   * и предстоящие по возрастанию начала, прошедшие по убыванию, походы
   * без дат последними по имени. Карточки внутри — по шкале приоритета,
   * при равенстве свежие сверху. Клиент порядок не пересортировывает.
   *
   * **`section` у карточки больше нет** (26.11.2026): место карточки в ответе
   * и есть её раздел. «Сообщения» — личные диалоги (`direct_chat`),
   * остальное — секции походов.
   */
  async listMine(userId: string): Promise<NotificationListDto> {
    const manager = this.dataSource.manager;

    const rows = await manager.find(Notification, {
      where: { recipientUserId: userId, archivedAt: IsNull() },
      relations: { subjectUser: true },
      order: { updatedAt: 'DESC' },
    });

    // Вышел ли смотрящий из похода — один запрос на весь список: от этого
    // зависит объяснение в карточке перевода (25.11.2026).
    const declinedTrips = await this.declinedTripsOf(manager, userId, rows);

    /**
     * Подписи упоминаний — один кеш на ответ (02.12.2026).
     *
     * Анонс чата сервер собирает из `messages.body`, где упоминание лежит
     * токеном; в карточке и мобильной панели человек должен видеть имя.
     * Кеш общий на все карточки: «Витязь» из двух чатов спрашивается один раз.
     */
    const mentions = new MentionPreview();

    const dtos: NotificationDto[] = [];
    for (const row of rows) {
      dtos.push(await this.toDto(manager, row, declinedTrips, mentions));
    }

    const personal = dtos
      .filter((dto) => dto.kind === 'direct_chat')
      .sort(
        (left, right) =>
          (right.unreadCount ?? 0) - (left.unreadCount ?? 0) ||
          Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
      );

    const geo = dtos
      .filter((dto) => isGeoTrackKind(dto.kind))
      .sort(
        (left, right) =>
          notificationPriority(right.kind) - notificationPriority(left.kind) ||
          Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
      );

    const system = dtos
      .filter(
        (dto) => dto.kind !== 'direct_chat' && !isGeoTrackKind(dto.kind),
      )
      .sort(
        (left, right) =>
          notificationPriority(right.kind) - notificationPriority(left.kind) ||
          Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
      );

    const sections = await this.buildSections(manager, system);

    return {
      sections,
      personal,
      geo,
      tripCount: sections.length,
      personalCount: personal.length,
      total: system.length + personal.length + geo.length,
    };
  }

  /**
   * Группировка системных карточек по походам и порядок секций (§1.1).
   *
   * Карточки без `trip_id` в секции не попадают: у всех видов, кроме
   * `direct_chat`, поход обязателен (§2.1), а строка без него — легаси-
   * аномалия, которую показывать негде.
   */
  private async buildSections(
    manager: EntityManager,
    system: readonly NotificationDto[],
  ): Promise<NotificationSectionDto[]> {
    const byTrip = new Map<string, NotificationDto[]>();

    for (const dto of system) {
      if (dto.tripId === null) continue;

      const items = byTrip.get(dto.tripId) ?? [];
      items.push(dto);
      byTrip.set(dto.tripId, items);
    }

    if (byTrip.size === 0) return [];

    const trips = await manager.find(Trip, {
      where: { id: In([...byTrip.keys()]) },
      relations: { goalObject: true },
    });
    const tripById = new Map(trips.map((trip) => [String(trip.id), trip]));

    const now = Date.now();
    const sections: Array<{
      trip: Trip;
      tripName: string;
      section: NotificationSectionDto;
      bucket: number;
      startsAtMs: number | null;
    }> = [];

    for (const [tripId, items] of byTrip) {
      const trip = tripById.get(tripId);
      // Поход удалён, а карточка осталась? FK `ON DELETE CASCADE` этого
      // не допускает, но секция без даты и имени всё равно читаемее 500-й.
      if (!trip) continue;

      const tripName = await tripNameOf(manager, trip);
      const startsAtMs = trip.startsAt ? trip.startsAt.getTime() : null;
      const past =
        trip.completedAt !== null ||
        (trip.endsAt !== null && trip.endsAt.getTime() < now);

      items.sort(
        (left, right) =>
          notificationPriority(right.kind) - notificationPriority(left.kind) ||
          Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
      );

      sections.push({
        trip,
        tripName,
        bucket: startsAtMs === null ? 2 : past ? 1 : 0,
        startsAtMs,
        section: {
          tripId,
          tripName,
          startsAt: trip.startsAt ? trip.startsAt.toISOString() : null,
          items,
        },
      });
    }

    sections.sort((left, right) => {
      if (left.bucket !== right.bucket) return left.bucket - right.bucket;

      // Предстоящие — ближайшие первыми; прошедшие — свежие первыми.
      if (left.startsAtMs !== null && right.startsAtMs !== null) {
        const byDate =
          left.bucket === 1
            ? right.startsAtMs - left.startsAtMs
            : left.startsAtMs - right.startsAtMs;

        if (byDate !== 0) return byDate;
      }

      // Без дат — по имени; при равенстве id, чтобы порядок не прыгал.
      const byName = left.tripName.localeCompare(right.tripName, 'ru');
      return byName !== 0 ? byName : left.section.tripId.localeCompare(right.section.tripId);
    });

    return sections.map((item) => item.section);
  }

  /**
   * «ОК» — убрать карточку без архива.
   *
   * Нельзя только у перевода: его состояние меняется подтверждением или
   * автосогласием, а «убрать, чтобы не мешало» оставило бы деньги висеть
   * в расчёте без карточки. Запрос платежа закрывается «ОК» (26.11.2026,
   * §2.4): это напоминание, а не обязательство подтвердить получение.
   */
  async close(userId: string, id: string): Promise<void> {
    const manager = this.dataSource.manager;
    const row = await manager.findOne(Notification, {
      where: { id: String(id), recipientUserId: userId },
    });

    if (!row) throw new NotFoundException('Уведомление не найдено');

    if (row.kind === 'money_transfer') {
      throw new BadRequestException(
        'Перевод закрывается подтверждением или истечением 72 часов',
      );
    }

    if (row.kind === 'geo_track_review') {
      throw new BadRequestException(
        'Запрос на проверку трека закрывается утверждением или отклонением',
      );
    }

    if (row.kind === 'geo_track_delete_request') {
      throw new BadRequestException(
        'Запрос на удаление трека закрывается решением утвердившего топографа',
      );
    }

    if (row.kind === 'geo_track_attention') {
      throw new BadRequestException(
        'Карточка «обратить внимание» снимается сама, когда топограф откроет объект',
      );
    }

    if (row.kind === 'geo_track_mismatch') {
      throw new BadRequestException(
        'Карточка «несоответствие» снимается сама, когда топограф откроет объект',
      );
    }

    await manager.delete(Notification, { id: row.id });
    this.events.emitNotifications([userId]);
  }

  /**
   * «прочитать все» в секции похода — двойная зелёная галочка (§1.3, §5.3).
   *
   * Удаляет активные карточки смотрящего по этому походу, **кроме денег
   * к действию**: `money_transfer` ждёт подтверждения, `payment_request` —
   * оплаты или собственного «ОК». Всё остальное удаляется без архива —
   * это и есть «прочитано»; следующее событие заведёт карточку заново.
   *
   * `left` — сколько активных карточек в секции осталось. По нему клиент
   * решает, исчезает ли секция, и не считает второй раз на своей стороне.
   */
  async readAll(
    userId: string,
    tripId: string,
  ): Promise<ReadAllNotificationsResultDto> {
    const manager = this.dataSource.manager;

    const closed = returningRows<{ id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "recipient_user_id" = $1
            AND "trip_id" = $2
            AND "archived_at" IS NULL
            AND "kind" NOT IN ($3, $4, $5)
        RETURNING "id"`,
        [userId, String(tripId), READ_ALL_KEEPS[0], READ_ALL_KEEPS[1], READ_ALL_KEEPS[2]],
      ),
    );

    const left = await manager.count(Notification, {
      where: {
        recipientUserId: userId,
        tripId: String(tripId),
        archivedAt: IsNull(),
      },
    });

    if (closed.length > 0) this.events.emitNotifications([userId]);

    return { closed: closed.length, left };
  }

  /**
   * Вошёл в раздел — карточки этого раздела больше не висят (10.12.2026).
   *
   * Заказчик: «Уведомление не отображается участникам, которые уже в разделе
   * Трансфер; при переходе в раздел, по которому есть уведомления, эти
   * уведомления должны самоудаляться». Карточка «Рейсы изменились» зовёт
   * в раздел; когда человек туда пришёл, он видит новую раскладку своими
   * глазами, и карточка становится шумом. Тот же смысл у «проблем
   * с транспортом»: место проверено в самом разделе.
   *
   * Живёт **на сервере**, а не в памяти устройства: карточка одна на
   * человека, и удалить её должно у всех его вкладок сразу. Удаление без
   * архива — это не «прочитано», а «уже не актуально»; новое изменение
   * заведёт карточку заново (§2.4).
   *
   * Карту «раздел → виды» держим здесь, а не на клиенте: клиент не должен
   * знать про виды уведомлений больше, чем рисует, а новый раздел добавит
   * сюда строку, а не третью копию списка в компоненте.
   */
  async dismissTripSection(
    userId: string,
    tripId: string,
    tab: string,
  ): Promise<number> {
    const kinds = SECTION_NOTIFICATION_KINDS[tab];
    if (kinds === undefined) return 0;

    const manager = this.dataSource.manager;

    const removed = returningRows<{ id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "recipient_user_id" = $1
            AND "trip_id" = $2
            AND "archived_at" IS NULL
            AND "kind" = ANY($3::text[])
        RETURNING "id"`,
        [userId, String(tripId), [...kinds]],
      ),
    );

    if (removed.length > 0) this.events.emitNotifications([userId]);

    return removed.length;
  }

  /**
   * Ушёл из похода — убрать его активные карточки этого похода (§4.4).   *
   * Остаётся только `money_transfer`: для покинувших поход это единственный
   * тип, а перевод, который уже висит, подтверждается из карточки.
   * Возвращает число удалённых строк — вызывающий по нему решает, слать ли
   * кадр «перечитай уведомления» после COMMIT.
   */
  async dropForTripUser(
    manager: EntityManager,
    tripId: string,
    userId: string,
  ): Promise<number> {
    const closed = returningRows<{ id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "recipient_user_id" = $1
            AND "trip_id" = $2
            AND "kind" <> 'money_transfer'
        RETURNING "id"`,
        [userId, String(tripId)],
      ),
    );

    return closed.length;
  }

  /**
   * Архив денежного уведомления.
   *
   * Причина по умолчанию — по виду: перевод архивируется подтверждением,
   * запрос платежа — оплатой. Приходят сюда и явные причины:
   * `expired72` — из автосогласия, `confirmed`/`paid` — из действий денег.
   */
  async archive(userId: string, id: string, reason?: ArchiveReason): Promise<void> {
    const manager = this.dataSource.manager;
    const row = await manager.findOne(Notification, {
      where: { id: String(id), recipientUserId: userId },
    });

    if (!row) throw new NotFoundException('Уведомление не найдено');

    if (!MONEY_KINDS.includes(row.kind)) {
      throw new BadRequestException(
        'В архив уходят только денежные уведомления',
      );
    }

    const resolved =
      reason ?? (row.kind === 'payment_request' ? 'paid' : 'confirmed');

    if (row.kind === 'payment_request' && resolved !== 'paid') {
      throw new BadRequestException(
        'Запрос платежа закрывается оплатой — причина paid',
      );
    }

    if (row.kind === 'money_transfer' && resolved === 'paid') {
      throw new BadRequestException('Перевод закрывается подтверждением');
    }

    // Повторная архивация — не ошибка: кнопку могли нажать дважды.
    if (row.archivedAt === null) {
      await manager.update(
        Notification,
        { id: row.id },
        { archivedAt: new Date(), archivedReason: resolved },
      );
    }

    this.events.emitNotifications([userId]);
  }

  /**
   * Новое сообщение в чате — карточка получателю.
   *
   * Личный диалог — только второму человеку; чат похода — всему составу
   * без отказавшихся. Автор себе не уведомляет: он и так знает.
   *
   * Заголовок личного — имя автора: для получателя это «собеседник».
   * Дедупликация — по диалогу, поэтому пять сообщений подряд обновляют
   * одну карточку, а не заводят пять.
   */
  async notifyChatMessage(
    conversationId: string | number,
    senderId: string,
    body: string,
  ): Promise<void> {
    await this.notifyChatMessageCore(conversationId, senderId, body);
  }

  /**
   * Системное сообщение в чате — такая же карточка, как у обычного
   * (28.11.2026).
   *
   * Заказчик: «такие системные сообщения в чатах равны обычным сообщениям…
   * уведомление». Автора у строки нет, поэтому карточку получает весь
   * активный состав, включая того, кто действие вызвал: «своё» здесь
   * не различается. Заголовок — название чата, анонс — текст события.
   */
  async notifySystemChatMessage(
    conversationId: string | number,
    body: string,
  ): Promise<void> {
    await this.notifyChatMessageCore(conversationId, null, body);
  }

  private async notifyChatMessageCore(
    conversationId: string | number,
    senderId: string | null,
    body: string,
  ): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await manager.findOne(Conversation, {
      where: { id: String(conversationId) },
    });

    if (!conversation) return;

    const recipients = await this.chatRecipients(
      manager,
      conversation,
      senderId ?? '',
    );
    if (recipients.length === 0) return;

    const isDirect = conversation.kind === 'direct';
    const sender = senderId
      ? await manager.findOne(User, { where: { id: senderId } })
      : null;
    let title: string;

    if (isDirect) {
      title = sender?.displayName ?? 'Личное сообщение';
    } else {
      /**
       * Имя похода в заголовок не входит (09.12.2026): секция панели уже
       * названа походом, а длинная подпись обрывалась на узкой колонке.
       */
      title = tripChatTitle(conversation.kind);
    }

    const kind: NotificationKind = isDirect ? 'direct_chat' : 'trip_chat';
    const shortBody = previewText(body);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind,
        title,
        // Анонс свёрнутой карточки — «автор: текст» (§3.20); содержимое
        // по-прежнему только текст, его рисует старый фронт.
        announce: chatAnnounce(sender?.displayName ?? null, shortBody),
        body: shortBody,
        dedupKey: `${kind}:${conversation.id}`,
        conversationId: conversation.id,
        tripId: conversation.tripId,
      });
    }

    this.events.emitNotifications(recipients);
  }

  /**
   * Уведомление о переводе — в транзакции `createCompensation`.
   *
   * Текст — тот же, что у личного сообщения: заказчик назвал формулировку
   * дословно, и второй её вариант разошёлся бы с первым при первой правке.
   *
   * **Получатель-виртуальный (25.11.2026).** У человека без аккаунта входа
   * нет, поэтому карточка уходит его владельцу, а `conversation_id` пуст:
   * диалога с виртуальным не заводят, и поле «Сообщение отправителю» на
   * такой карточке не рисуется. Текст называет участника по имени, чтобы
   * владелец понял, за кого перевод.
   */
  async notifyMoneyTransfer(
    manager: EntityManager,
    params: {
      recipientUserId: string;
      tripId: string;
      compensationId: string;
      conversationId: string | null;
      body: string;
    },
  ): Promise<void> {
    await this.upsert(manager, {
      recipientUserId: params.recipientUserId,
      kind: 'money_transfer',
      title: 'Денежный перевод',
      // Текст перевода не меняется (п.8 решения заказчика): анонс и
      // содержимое совпадают, для этого вида так и должно быть.
      announce: params.body,
      body: params.body,
      dedupKey: `money_transfer:${params.compensationId}`,
      conversationId: params.conversationId,
      tripId: params.tripId,
      compensationId: params.compensationId,
    });
  }

  /**
   * «Установлен залог» — активному составу (26.11.2026, §3.7).
   *
   * Это **не** персональное «ты должен»: участник сам решает
   * в «Бухгалтерии», покрыть залог расходами или переводом. Получатели —
   * `going`, `maybe`, `helping` (§4.1), кроме автора действия; людям без
   * аккаунта карточка не нужна — войти в приложение им нечем.
   *
   * Ключ `trip_deposit:<поход>`: повторное изменение суммы обновляет ту же
   * карточку. Снятие залога удаляет её — `dropTripDeposit`.
   */
  async notifyTripDeposit(
    manager: EntityManager,
    params: {
      tripId: string;
      tripName: string;
      amountRub: number;
      recipientIds: readonly string[];
    },
  ): Promise<void> {
    const text = depositText(params.tripName, params.amountRub);

    for (const recipientId of params.recipientIds) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'trip_deposit',
        ...text,
        dedupKey: tripDepositKey(params.tripId),
        tripId: params.tripId,
      });
    }
  }

  /**
   * Залог снят — карточки «Установлен залог» больше нет.
   *
   * Возвращает получателей, чтобы вызывающий после COMMIT разослал
   * сигнал «перечитай уведомления»: удаление строки само по себе кадр
   * не порождает.
   */
  async dropTripDeposit(
    manager: EntityManager,
    tripId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'trip_deposit'
            AND "dedup_key" = $1
        RETURNING "recipient_user_id"`,
        [tripDepositKey(tripId)],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Перенос дат — `trip_dates` (§3.2).
   *
   * Карточка одна на поход: повторный перенос обновляет её, а не заводит
   * вторую. Текст называет автора правки, а не поход — имя похода уже
   * в заголовке секции (§3.0).
   */
  async notifyTripDates(
    manager: EntityManager,
    params: {
      tripId: string;
      authorUserId: string;
      startsAt: Date | null;
      endsAt: Date | null;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const author = await this.userSummary(manager, params.authorUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_dates',
      ...tripDatesText(
        author.displayName,
        author.gender,
        params.startsAt,
        params.endsAt,
      ),
      dedupKey: `trip_dates:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Отмена похода — `trip_cancelled` (§3.3).
   *
   * Карточка одна на поход (`trip_cancelled:<поход>`): повторной отмены
   * не бывает, а если бы ключ делился по получателю, при возврате похода
   * в строй (будущая фича) у людей остались бы две разные строки.
   * Получатели приходят готовыми — активный состав без автора; виртуальные
   * и ушедшие исключены в `tripAudience`.
   */
  async notifyTripCancelled(
    manager: EntityManager,
    params: { tripId: string; recipientIds: readonly string[] },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_cancelled',
      ...tripCancelledText(),
      dedupKey: `trip_cancelled:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /** Смена цели — `trip_goal` (§3.4): одна карточка на поход. */
  async notifyTripGoal(
    manager: EntityManager,
    params: {
      tripId: string;
      goalName: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_goal',
      ...tripGoalText(params.goalName),
      dedupKey: `trip_goal:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /** Изменение маршрута — `trip_route` (§3.5): одна карточка на поход. */
  async notifyTripRoute(
    manager: EntityManager,
    params: {
      tripId: string;
      routeText: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_route',
      ...tripRouteText(params.routeText),
      dedupKey: `trip_route:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Новый участник — `participant_joined` (§3.8).
   *
   * Ключ содержит человека: второй новый участник — вторая карточка,
   * а повторный перевод того же человека в «иду» обновляет первую.
   */
  async notifyParticipantJoined(
    manager: EntityManager,
    params: {
      tripId: string;
      subjectUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const subject = await this.userSummary(manager, params.subjectUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'participant_joined',
      ...participantJoinedText(subject.displayName, subject.gender),
      dedupKey: `participant_joined:${params.tripId}:${params.subjectUserId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Приглашение в поход — `trip_invite` (08.12.2026).
   *
   * Получатель — сам приглашённый: до этого он узнавал о приглашении,
   * только зайдя в «Мои походы». Ключ содержит поход и человека: повторное
   * приглашение после отзыва обновляет карточку, а не плодит вторую.
   * Имя пригласившего — в тексте: в походе несколько человек, и «тебя
   * пригласили» без имени не говорит, к кому идти.
   */
  async notifyTripInvite(
    manager: EntityManager,
    params: {
      tripId: string;
      inviteeUserId: string;
      inviterUserId: string;
    },
  ): Promise<string[]> {
    const trip = await manager.findOne(Trip, {
      where: { id: params.tripId },
      relations: { goalObject: true },
    });
    if (!trip) return [];

    const inviter = await this.userSummary(manager, params.inviterUserId);
    const title = await tripNameOf(manager, trip);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_invite',
      ...tripInviteText(inviter.displayName, title),
      dedupKey: `trip_invite:${params.tripId}:${params.inviteeUserId}`,
      recipientIds: [params.inviteeUserId],
    });
  }

  /**
   * Отказ от приглашения — `invite_declined` (08.12.2026).
   *
   * Получатели — тот, кто позвал, и организатор похода (когда звал не он):
   * раньше отказ был виден только системной строкой в чате участников.
   * Отозванное организатором приглашение сюда не идёт — это не отказ.
   */
  async notifyInviteDeclined(
    manager: EntityManager,
    params: {
      tripId: string;
      inviteeUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const trip = await manager.findOne(Trip, {
      where: { id: params.tripId },
      relations: { goalObject: true },
    });
    if (!trip) return [];

    const invitee = await this.userSummary(manager, params.inviteeUserId);
    const title = await tripNameOf(manager, trip);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'invite_declined',
      ...inviteDeclinedText(invitee.displayName, title),
      dedupKey: `invite_declined:${params.tripId}:${params.inviteeUserId}`,
      recipientIds: recipients,
    });
  }

  /** Отказ от участия — `participant_left` (§3.9). */
  async notifyParticipantLeft(
    manager: EntityManager,
    params: {
      tripId: string;
      subjectUserId: string;
      status: ParticipantStatus;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const subject = await this.userSummary(manager, params.subjectUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'participant_left',
      ...participantLeftText(subject.displayName, subject.gender, params.status),
      dedupKey: `participant_left:${params.tripId}:${params.subjectUserId}`,
      recipientIds: recipients,
    });
  }

  /** Роль назначена — `role_assigned` (§3.15), ключ на человека и роль. */
  async notifyRoleAssigned(
    manager: EntityManager,
    params: {
      tripId: string;
      subjectUserId: string;
      role: { code: string; name: string };
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const subject = await this.userSummary(manager, params.subjectUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'role_assigned',
      ...roleAssignedText(subject.displayName, subject.gender, params.role),
      dedupKey: `role_assigned:${params.tripId}:${params.subjectUserId}:${params.role.code}`,
      recipientIds: recipients,
    });
  }

  /** Роль снята — `role_removed` (§3.16). */
  async notifyRoleRemoved(
    manager: EntityManager,
    params: {
      tripId: string;
      subjectUserId: string;
      role: { code: string; name: string };
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const subject = await this.userSummary(manager, params.subjectUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'role_removed',
      ...roleRemovedText(subject.displayName, subject.gender, params.role),
      dedupKey: `role_removed:${params.tripId}:${params.subjectUserId}:${params.role.code}`,
      recipientIds: recipients,
    });
  }

  /**
   * Общественный расход — `trip_expense` (§3.17).
   *
   * Ключ — id расхода: два чека дают две карточки, их закрывает двойная
   * галочка. Повторная отправка офлайн-чека с тем же `clientId` до сюда
   * не доходит: `insertExpense` возвращает «уже было» и уведомление
   * не создаёт.
   */
  async notifyTripExpense(
    manager: EntityManager,
    params: {
      tripId: string;
      expenseId: string;
      payerUserId: string;
      description: string;
      amountRub: number;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const payer = await this.userSummary(manager, params.payerUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'trip_expense',
      ...tripExpenseText(
        payer.displayName,
        payer.gender,
        params.description,
        params.amountRub,
      ),
      dedupKey: `trip_expense:${params.expenseId}`,
      recipientIds: recipients,
    });
  }

  /**
   * «Билет на проезд» — лично принятому пассажиру (§3.10).
   *
   * Карточка адресная, получатель считается здесь: у человека без аккаунта
   * входа нет, и место «выдали» его ведущему (§4.2). Автор действия карточку
   * не получает — это и есть «водителя не уведомляем о его же машине»:
   * владелец едет в своём ТС пассажиром, но действие совершил он.
   *
   * Ключ `transfer_seat:<рейс>:<человек>`: «туда» и «обратно» — разные
   * машины, поэтому две карточки; повторная посадка того же человека на тот
   * же рейс только обновляет первую.
   */
  async notifyTransferSeat(
    manager: EntityManager,
    params: {
      tripId: string;
      legId: string;
      passengerUserId: string;
      actorUserId: string;
      driverName: string;
      vehicleTitle: string | null;
      vehiclePlate: string | null;
    },
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      params.passengerUserId,
    );

    if (recipientId === null || recipientId === params.actorUserId) return [];

    await this.upsert(manager, {
      recipientUserId: recipientId,
      kind: 'transfer_seat',
      ...transferSeatText(
        params.driverName,
        params.vehicleTitle,
        params.vehiclePlate,
      ),
      dedupKey: `transfer_seat:${params.legId}:${params.passengerUserId}`,
      tripId: params.tripId,
    });

    return [recipientId];
  }

  /**
   * «Трансфер: произошли изменения» — общая карточка раздела (10.12.2026).
   *
   * Заказчик после живой проверки: кроме личного «остался без места» нужна
   * общая карточка на прочие правки раздела — изменение рейсов, посадки,
   * уход пассажира. Кнопка в ней ведёт в «Трансфер».
   *
   * Ключ `transfer_changed:<поход>`: правку рейсов делают по нескольку раз
   * за вечер, и каждая должна обновлять одну карточку, а не заводить новую
   * (то же правило, что у раскладки, §3.13). Получателей собирает
   * вызывающий: аудитория — активный состав без автора, а тех, кому в этом
   * же действии ушло личное «проблемы с транспортом», он исключает сам.
   */
  async notifyTransferChanged(
    manager: EntityManager,
    params: {
      tripId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'transfer_changed',
      ...transferChangedText(),
      dedupKey: `transfer_changed:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * «Проблемы с транспортом» — лично потерявшему место (§3.11).   *
   * Ключ `transfer_lost:<поход>`: карточка одна на поход, а не на машину —
   * человеку важно «ехать не на чем», а не в какой машине освободилось
   * место. Второй потерянный рейс её обновляет.
   *
   * Своё действие не уведомляется: ушёл сам или убрал свою машину — карточки
   * нет (в тексте «тебе», адресат — сам потерпевший).
   */
  async notifyTransferLost(
    manager: EntityManager,
    params: {
      tripId: string;
      passengerUserId: string;
      actorUserId: string;
    },
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      params.passengerUserId,
    );

    if (recipientId === null || recipientId === params.actorUserId) return [];

    await this.upsert(manager, {
      recipientUserId: recipientId,
      kind: 'transfer_lost',
      ...transferLostText(),
      dedupKey: `transfer_lost:${params.tripId}`,
      tripId: params.tripId,
    });

    return [recipientId];
  }

  /**
   * Место нашлось — «проблемы с транспортом» больше нет (§3.11).
   *
   * Удаление, а не архив: потеряет снова — карточка создастся заново, и это
   * ровно тот цикл, который описал заказчик. Возвращаются получатели, чтобы
   * вызывающий после COMMIT разослал кадр «перечитай уведомления».
   */
  async dropTransferLost(
    manager: EntityManager,
    tripId: string,
    passengerUserId: string,
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      passengerUserId,
    );

    if (recipientId === null) return [];

    return this.dropCards(manager, 'transfer_lost', `transfer_lost:${tripId}`, [
      recipientId,
    ]);
  }

  /**
   * Место в машине потеряно — «билет» больше недействителен (26.11.2026).
   *
   * Заказчик: держать рядом «Билет на проезд» и «Проблемы с транспортом»
   * значит говорить человеку две противоположные вещи. Карточка `transfer_seat`
   * личная и ключуется рейсом (`transfer_seat:<рейс>:<человек>`), поэтому
   * удаляется точечно: остальные места (обратный рейс, вторая машина)
   * остаются со своими билетами. Вернут место — карточка создастся заново
   * тем же ключом.
   */
  async dropTransferSeat(
    manager: EntityManager,
    legId: string,
    passengerUserId: string,
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      passengerUserId,
    );

    if (recipientId === null) return [];

    return this.dropCards(
      manager,
      'transfer_seat',
      `transfer_seat:${legId}:${passengerUserId}`,
      [recipientId],
    );
  }

  /**
   * «Проблемы с палаткой» — лично потерявшему место (§3.12).
   *
   * Пол берётся у потерявшего: «остался» / «осталась» (§3.0). Ключ
   * `tent_lost:<поход>` — одна карточка на поход: распределение по палаткам
   * одно на весь поход, а не по ночам.
   */
  async notifyTentLost(
    manager: EntityManager,
    params: { tripId: string; lostUserId: string; actorUserId: string },
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      params.lostUserId,
    );

    if (recipientId === null || recipientId === params.actorUserId) return [];

    const person = await this.userSummary(manager, params.lostUserId);

    await this.upsert(manager, {
      recipientUserId: recipientId,
      kind: 'tent_lost',
      ...tentLostText(person.gender),
      dedupKey: `tent_lost:${params.tripId}`,
      tripId: params.tripId,
    });

    return [recipientId];
  }

  /** Место в палатке нашлось — карточка `tent_lost` удаляется (§3.12). */
  async dropTentLost(
    manager: EntityManager,
    tripId: string,
    lostUserId: string,
  ): Promise<string[]> {
    const recipientId = await this.personalRecipientUserId(
      manager,
      lostUserId,
    );

    if (recipientId === null) return [];

    return this.dropCards(manager, 'tent_lost', `tent_lost:${tripId}`, [
      recipientId,
    ]);
  }

  /**
   * Все ночи перестали быть палатками — карточки `tent_lost` похода уходят
   * целиком (§3.12): «проблемы с палаткой» больше нет ни у кого.
   */
  async dropTentLostForTrip(
    manager: EntityManager,
    tripId: string,
  ): Promise<string[]> {
    return this.dropCards(manager, 'tent_lost', `tent_lost:${tripId}`);
  }

  /**
   * Правка общей раскладки — `meals_layout` (§3.13).
   *
   * Ключ `meals_layout:<поход>`: повторная правка обновляет карточку, а не
   * заводит вторую — раскладку правят по нескольку раз за вечер. Личный
   * список, отметки «куплено» и чеки сюда не доходят: их генераторы живут
   * в других местах `TripMealsService`.
   */
  async notifyMealsLayout(
    manager: EntityManager,
    params: {
      tripId: string;
      authorUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const author = await this.userSummary(manager, params.authorUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'meals_layout',
      ...mealsLayoutText(author.displayName, author.gender),
      dedupKey: `meals_layout:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Закупка продуктов — `meals_purchase` (§3.14).
   *
   * Ключ `meals_purchase:<поход>:<покупатель>`: у каждого покупателя своя
   * карточка, а серия его отметок подряд обновляет одну. Имя и пол — того,
   * кого указали покупателем, а не того, кто поставил галочку: закупает один,
   * отмечать может другой.
   */
  async notifyMealsPurchase(
    manager: EntityManager,
    params: {
      tripId: string;
      buyerUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const buyer = await this.userSummary(manager, params.buyerUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'meals_purchase',
      ...mealsPurchaseText(buyer.displayName, buyer.gender),
      dedupKey: `meals_purchase:${params.tripId}:${params.buyerUserId}`,
      recipientIds: recipients,
    });
  }

  /**
   * «Запрос платежа» — снова адресный: только должникам (§3.6).
   *
   * Решение 26.11.2026 отменяет групповое «всем идущим» 25.11.2026.
   * Карточку получает конкретный человек с отрицательным балансом (или
   * с нулём при установленном залоге); сумму и формулу считает
   * `TripFinanceService`, здесь только текст.
   *
   * Одна карточка на пару «поход + человек»: повторное нажатие обновляет
   * её. Ключ содержит id получателя, а не похода, — иначе второй должник
   * не смог бы получить свою.
   */
  async notifyPaymentRequest(
    manager: EntityManager,
    params: {
      recipientUserId: string;
      tripId: string;
      authorName: string;
    },
  ): Promise<void> {
    await this.upsert(manager, {
      recipientUserId: params.recipientUserId,
      kind: 'payment_request',
      ...paymentRequestText(params.authorName),
      dedupKey: `payment_request:${params.tripId}:${params.recipientUserId}`,
      tripId: params.tripId,
    });
  }

  /**
   * Аудитория групповой карточки — активный состав похода (§4.1).
   *
   * `going`, `maybe`, `helping`; `invited` — ещё приглашение, `declined` —
   * уже не участник. Виртуальные исключаются: у них нет входа, а их
   * ведущий получает карточку как обычный участник, только если сам идёт.
   *
   * Автор действия исключается **всегда**, а если автор — виртуальный,
   * то и его ведущий: действие совершил он, уведомлять его же о своём
   * действии незачем (§4.2).
   *
   * `exceptUserIds` — субъект уведомления («новый участник», назначенная
   * роль) и любые дополнительные исключения конкретного вида.
   */
  async tripAudience(
    manager: EntityManager,
    tripId: string,
    options: {
      actorUserId?: string | null;
      exceptUserIds?: readonly string[];
    } = {},
  ): Promise<string[]> {
    const participants = await manager.find(TripParticipant, {
      where: { tripId, status: In(ACTIVE_STATUSES) },
      relations: { user: true },
      order: { createdAt: 'ASC', userId: 'ASC' },
    });

    const except = new Set(options.exceptUserIds ?? []);

    if (options.actorUserId) {
      except.add(options.actorUserId);

      const actor = await manager.findOne(User, {
        where: { id: options.actorUserId },
      });

      if (actor?.isVirtual && actor.virtualOwnerUserId) {
        except.add(actor.virtualOwnerUserId);
      }
    }

    return [
      ...new Set(
        participants
          .filter(
            (row) => row.user?.isVirtual !== true && !except.has(row.userId),
          )
          .map((row) => row.userId),
      ),
    ];
  }

  /**
   * Заявка на участие — `participant_request` (28.11.2026).
   *
   * Получатели — организаторы похода, поэтому аудиторию собирает
   * `organizerRecipientIds`, а не `tripAudience`: заявку решают они,
   * остальному составу она не адресована. Ключ содержит кандидата:
   * повторная заявка того же человека обновляет карточку, вторая заявка
   * другого — вторая карточка.
   *
   * Вызывается в транзакции создания тикета: карточка не должна появиться,
   * если заявка откатилась. Кадр `notifications` шлёт вызывающий после
   * COMMIT.
   */
  async notifyParticipantRequest(
    manager: EntityManager,
    params: {
      tripId: string;
      subjectUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    const subject = await this.userSummary(manager, params.subjectUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'participant_request',
      ...participantRequestText(subject.displayName),
      dedupKey: `participant_request:${params.tripId}:${params.subjectUserId}`,
      recipientIds: recipients,
      subjectUserId: params.subjectUserId,
    });
  }

  /**
   * Кому адресована заявка: организатор и соорганизаторы (§4.1).
   *
   * Организатор — колонка `trips.organizer_user_id`; соорганизаторы — роль
   * `coOrganizer` в составе (то же правило, что `isOrganizerOrCoOrganizer`
   * у `TripsService`). Виртуальных здесь быть не может: организатор —
   * живой автор, роль выдаётся только человеку с аккаунтом.
   */
  async organizerRecipientIds(
    manager: EntityManager,
    tripId: string,
  ): Promise<string[]> {
    const trip = await manager.findOne(Trip, { where: { id: tripId } });
    if (!trip) return [];

    const ids = [trip.organizerUserId];

    const role = await manager.findOne(Role, {
      where: { code: 'coOrganizer' },
    });

    if (role) {
      const rows = await manager.find(TripParticipantRole, {
        where: { tripId, roleId: role.id },
      });

      for (const row of rows) ids.push(row.userId);
    }

    return uniqueIds(ids);
  }

  /**
   * Заявка разобрана — карточки больше нет (28.11.2026).
   *
   * Приняли или отклонили — неважно: тикета нет, и уведомление теряет
   * предмет. Возвращаются получатели, чьи строки ушли, чтобы вызвающий
   * после COMMIT отправил им кадр `notifications`.
   */
  async dropParticipantRequest(
    manager: EntityManager,
    tripId: string,
    subjectUserId: string,
  ): Promise<string[]> {
    return this.dropCards(
      manager,
      'participant_request',
      `participant_request:${tripId}:${subjectUserId}`,
    );
  }

  /**
   * Запрос топографу проверить трек (15.12.2026).
   *
   * Получатели — уже выбранные сервисом гео-слоя до трёх топографов.
   * Ключ содержит трек и круг: переназначение через неделю создаёт новый
   * круг и новую карточку, старые карточки сервис снимает отдельно.
   */
  async notifyGeoReview(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      round: number;
      trackName: string;
      authorUserId: string;
      authorName: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_review',
        title: 'Проверка трека',
        announce: `Новый трек «${params.trackName}» ждёт проверки`,
        body:
          `Опубликован трек «${params.trackName}». ` +
          `Тебе доверено проверить его.`,
        dedupKey: `geo_track_review:${params.geoObjectId}:${params.round}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.authorUserId,
      });
    }

    return recipients;
  }

  /** Снять все активные запросы проверки этого трека, вернуть получателей. */
  async dropGeoReviewCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'geo_track_review'
            AND "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /** Трек утверждён — сообщить автору (15.12.2026). */
  async notifyGeoApproved(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      authorUserId: string;
      actorUserId: string;
      actorName: string;
    },
  ): Promise<string[]> {
    await this.upsert(manager, {
      recipientUserId: params.authorUserId,
      kind: 'geo_track_approved',
      title: 'Трек утверждён',
      announce: `Трек «${params.trackName}» утверждён`,
      body: `Трек «${params.trackName}» утверждён.`,
      dedupKey: `geo_track_approved:${params.geoObjectId}`,
      geoObjectId: params.geoObjectId,
      subjectUserId: params.actorUserId,
    });

    return [params.authorUserId];
  }

  /** Трек отклонён и удалён — сообщить автору (15.12.2026). */
  async notifyGeoRejected(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      authorUserId: string;
      actorUserId: string;
      actorName: string;
    },
  ): Promise<string[]> {
    await this.upsert(manager, {
      recipientUserId: params.authorUserId,
      kind: 'geo_track_rejected',
      title: 'Трек снят с публикации',
      announce: `Трек «${params.trackName}» снят с публикации`,
      body: `Трек «${params.trackName}» отклонён и снят с публикации.`,
      dedupKey: `geo_track_rejected:${params.geoObjectId}`,
      geoObjectId: params.geoObjectId,
      subjectUserId: params.actorUserId,
    });

    return [params.authorUserId];
  }

  /** Снять ожидающие карточки запроса удаления этого трека, вернуть получателей. */
  async dropGeoDeleteCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" IN ('geo_track_delete_request', 'geo_track_delete_requested')
            AND "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Запрос на удаление утверждённого объекта — трём случайным топографам.
   *
   * Ответ даёт любой из назначенных: достаточно подтверждения одного.
   * Ключ содержит запрос, поэтому новый круг после недели молчания
   * создаёт новые карточки; старые сервис снимает отдельно.
   */
  async notifyGeoDeleteRequest(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      requesterUserId: string;
      requestId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_delete_request',
        title: 'Запрос на удаление объекта',
        announce: `Объект «${params.trackName}»: запрос на удаление`,
        body:
          `Просит удалить утверждённый объект «${params.trackName}». ` +
          `На ответ — неделя.`,
        dedupKey: `geo_track_delete_request:${params.geoObjectId}:${params.requestId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.requesterUserId,
      });
    }

    return recipients;
  }

  /** Автору: запрошено удаление его трека. */
  async notifyGeoDeleteRequested(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      requesterUserId: string;
      authorUserId: string;
      requestId: string;
    },
  ): Promise<string[]> {
    await this.upsert(manager, {
      recipientUserId: params.authorUserId,
      kind: 'geo_track_delete_requested',
      title: 'Запрошено удаление трека',
      announce: `Трек «${params.trackName}»: запрошено удаление`,
      body:
        `Запрошено удаление трека «${params.trackName}». ` +
        `Решение примет топограф, утвердивший трек.`,
      dedupKey: `geo_track_delete_requested:${params.geoObjectId}:${params.requestId}`,
      geoObjectId: params.geoObjectId,
      subjectUserId: params.requesterUserId,
    });

    return [params.authorUserId];
  }

  /** Трек удалён — автору. */
  async notifyGeoDeleted(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      authorUserId: string;
      actorUserId: string;
    },
  ): Promise<string[]> {
    await this.upsert(manager, {
      recipientUserId: params.authorUserId,
      kind: 'geo_track_deleted',
      title: 'Трек удалён',
      announce: `Трек «${params.trackName}» удалён`,
      body: `Трек «${params.trackName}» удалён.`,
      dedupKey: `geo_track_deleted:${params.geoObjectId}`,
      geoObjectId: params.geoObjectId,
      subjectUserId: params.actorUserId,
    });

    return [params.authorUserId];
  }

  /** Запрос на удаление отклонён — автору и заявителю. */
  async notifyGeoDeleteDeclined(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      authorUserId: string;
      requesterUserId: string;
      actorUserId: string;
      requestId: string;
    },
  ): Promise<string[]> {
    const recipients = uniqueIds([
      params.authorUserId,
      params.requesterUserId,
    ]);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_delete_declined',
        title: 'Запрос на удаление отклонён',
        announce: `Трек «${params.trackName}»: удаление отклонено`,
        body: `Запрос на удаление трека «${params.trackName}» отклонён.`,
        dedupKey: `geo_track_delete_declined:${params.requestId}:${recipientId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.actorUserId,
      });
    }

    return recipients;
  }

  /**
   * «Просит обратить внимание» (16.12.2026).
   *
   * Карточка уходит топографам в общую секцию geo. Ключ дедупликации —
   * получатель и трек: повторные нажатия обновляют ту же карточку
   * (`updated_at` сдвигается, карточка всплывает наверх), а не плодят
   * бесконечные дубли. Получателей выбирает сервис гео-слоя.
   */
  async notifyGeoAttention(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      requesterUserId: string;
      requesterName: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_attention',
        title: 'Просят обратить внимание',
        announce: `Трек «${params.trackName}»: просят обратить внимание`,
        body:
          `${params.requesterName} просит обратить внимание на ` +
          `«${params.trackName}».`,
        dedupKey: `geo_track_attention:${params.geoObjectId}:${recipientId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.requesterUserId,
      });
    }

    return recipients;
  }

  /**
   * Есть ли по объекту активный уведомительный комплект.
   *
   * Нужен, чтобы не плодить второй комплект поверх приёмки, <!>, запроса
   * удаления или «обратить внимание»: пока хоть одна такая карточка
   * активна, новые по этому объекту не создаются.
   */
  async hasActiveGeoNotifications(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<boolean> {
    const rows = await manager.query(
      `SELECT 1 FROM "notifications"
        WHERE "geo_object_id" = $1
          AND "archived_at" IS NULL
          AND "kind" = ANY($2::text[])
        LIMIT 1`,
      [geoObjectId, GEO_ACTIVE_KIT_KINDS],
    );

    return rows.length > 0;
  }

  /** Снять все карточки топографов по объекту, вернуть получателей. */
  async dropGeoTopographerCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "geo_object_id" = $1
            AND "kind" IN (
              'geo_track_review', 'geo_track_attention',
              'geo_track_mismatch', 'geo_track_delete_request',
              'geo_photo_proposal'
            )
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Снять все «просит обратить внимание» по объекту.
   *
   * Карточка адресована топографу, но замечание читает объект целиком:
   * любой топограф, открывший объект, уже увидел его, поэтому карточки
   * снимаются у всех получателей сразу. Кнопки «ОК» у этого вида нет.
   */
  async dropGeoAttentionCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'geo_track_attention'
            AND "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Переименовать объект в текстах его активных уведомлений.
   *
   * Автор (а после утверждения — топограф) меняет тип, а вместе с типом
   * меняется автоимя. В `announce` и `body` всех карточек по объекту имя
   * стоит в кавычках «…»; меняем только его, чтобы не пересобирать
   * уведомления заново и не терять их `updatedAt`/порядок. Получатели
   * возвращаются, чтобы вызывающий после COMMIT разослал им кадр
   * `notifications`: текст обновляется и без перезагрузки.
   */
  async renameGeoNotifications(
    manager: EntityManager,
    geoObjectId: string,
    oldName: string,
    newName: string,
  ): Promise<string[]> {
    if (oldName === newName) return [];

    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `UPDATE "notifications"
            SET "announce" = replace("announce", $2, $3),
                "body" = replace("body", $2, $3)
          WHERE "geo_object_id" = $1
            AND "archived_at" IS NULL
            AND (position($2 in "announce") > 0 OR position($2 in "body") > 0)
        RETURNING "recipient_user_id"`,
        [geoObjectId, `«${oldName}»`, `«${newName}»`],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /** Снять все <!>-уведомления по объекту (топограф открыл объект). */
  async dropGeoMismatchCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'geo_track_mismatch'
            AND "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /** Флаг <!> на утверждённом объекте — трём случайным топографам. */
  async notifyGeoMismatch(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      actorUserId: string;
      actorName: string;
      message: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_mismatch',
        title: 'Сообщение о несоответствии',
        announce: `${params.actorName}: ${params.message}`,
        body:
          `На объекте «${params.trackName}» отмечено несоответствие: ` +
          `${params.message}`,
        dedupKey: `geo_track_mismatch:${params.geoObjectId}:${recipientId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.actorUserId,
      });
    }

    return recipients;
  }

  /**
   * Предложено новое фото объекта (18.12.2026, шаг 6).
   *
   * Получатели — выбранные сервисом гео-слоя три случайных топографа.
   * Ключ — объект и получатель: пока карточка активна, второе предложение
   * по тому же объекту новую не создаёт (сервис проверяет активный
   * комплект до вызова). После решения карточки снимаются, и следующее
   * предложение снова зовёт топографов.
   */
  async notifyGeoPhotoProposal(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      actorUserId: string;
      actorName: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_photo_proposal',
        title: 'Предложено новое фото',
        announce: `${params.actorName} предложил новое фото`,
        body:
          `${params.actorName} предложил новое фото для объекта ` +
          `«${params.trackName}». Выберите его в чате объекта.`,
        dedupKey: `geo_photo_proposal:${params.geoObjectId}:${recipientId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.actorUserId,
      });
    }

    return recipients;
  }

  /** Снять карточки предложений фото по объекту; вернуть получателей. */
  async dropGeoPhotoProposalCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'geo_photo_proposal'
            AND "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Автор набрал 38 дизлайков — вопрос членства админу сайта (шаг 6).
   *
   * Адресат — захардкоженный админ (`calendar/admin.ts`), не роль в базе.
   * Карточка без объекта: сам объект к этому моменту удалён, а вопрос —
   * о человеке. Ключ включает автора и получателя, поэтому повторный
   * запуск порога не плодит дублей.
   */
  async notifyGeoAuthorBanned(
    manager: EntityManager,
    params: {
      authorUserId: string;
      authorName: string;
      dislikes: number;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_author_banned',
        title: 'Вопрос членства',
        announce: `${params.authorName}: ${params.dislikes} дизлайков`,
        body:
          `${params.authorName} получил ${params.dislikes} дизлайков от ` +
          'топографов. Реши вопрос членства: публикация геообъектов, ' +
          'запись в чаты и предложение фото закрыты.',
        dedupKey: `geo_author_banned:${params.authorUserId}:${recipientId}`,
        subjectUserId: params.authorUserId,
      });
    }

    return recipients;
  }

  /** Автор достиг 38 км и стал топографом — одно сообщение ему. */
  async notifyGeoTopographerPromoted(
    manager: EntityManager,
    params: { userId: string; text: string },
  ): Promise<string[]> {
    await this.upsert(manager, {
      recipientUserId: params.userId,
      kind: 'geo_topographer_promoted',
      title: 'Ты теперь топограф',
      announce: params.text,
      body: params.text,
      dedupKey: `geo_topographer_promoted:${params.userId}`,
    });

    return [params.userId];
  }

  /** Загадка разгадана: автору — «{user} разгадал твою загадку». */
  async notifyGeoRiddleSolved(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      authorUserId: string;
      solverUserId: string;
      solverName: string;
    },
  ): Promise<string[]> {
    const text = `${params.solverName} разгадал твою загадку`;
    await this.upsert(manager, {
      recipientUserId: params.authorUserId,
      kind: 'geo_riddle_solved',
      title: 'Загадка разгадана',
      announce: text,
      body: text,
      dedupKey: `geo_riddle_solved:${params.geoObjectId}`,
      geoObjectId: params.geoObjectId,
      subjectUserId: params.solverUserId,
    });

    return [params.authorUserId];
  }

  /** Снять карточку «разгадана» по объекту; при желании — только у одного получателя. */
  async dropGeoRiddleCards(
    manager: EntityManager,
    geoObjectId: string,
    recipientUserId?: string,
  ): Promise<string[]> {
    const params: unknown[] = [geoObjectId];
    let recipientSql = '';
    if (recipientUserId !== undefined) {
      params.push(recipientUserId);
      recipientSql = ` AND "recipient_user_id" = $${params.length}`;
    }
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'geo_riddle_solved'
            AND "geo_object_id" = $1${recipientSql}
        RETURNING "recipient_user_id"`,
        params,
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /** Снять все карточки гео-объекта (загадку закрыли — объекта больше нет). */
  async dropGeoObjectCards(
    manager: EntityManager,
    geoObjectId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "geo_object_id" = $1
        RETURNING "recipient_user_id"`,
        [geoObjectId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /** Неделя на ответ прошла — запрос истёк, трек остался. */
  async notifyGeoDeleteExpired(
    manager: EntityManager,
    params: {
      geoObjectId: string;
      trackName: string;
      authorUserId: string;
      requesterUserId: string;
      requestId: string;
    },
  ): Promise<string[]> {
    const recipients = uniqueIds([
      params.authorUserId,
      params.requesterUserId,
    ]);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: 'geo_track_delete_expired',
        title: 'Запрос на удаление истёк',
        announce: `Трек «${params.trackName}»: запрос истёк`,
        body:
          `Неделя на ответ прошла — запрос на удаление трека ` +
          `«${params.trackName}» истёк, трек остаётся на месте.`,
        dedupKey: `geo_track_delete_expired:${params.requestId}:${recipientId}`,
        geoObjectId: params.geoObjectId,
        subjectUserId: params.requesterUserId,
      });
    }

    return recipients;
  }

  /**
   * Кому лично адресована карточка (§4.2): виртуальному — его ведущему.
   *
   * У человека без аккаунта входа нет. Если владельца нет (так не должно
   * быть, но данные могли остаться от удалённого пользователя), карточку
   * класть некуда — `null`, и вызывающий её не создаёт.
   */
  async personalRecipientUserId(
    manager: EntityManager,
    userId: string,
  ): Promise<string | null> {
    const user = await manager.findOne(User, { where: { id: userId } });
    if (!user) return null;
    if (user.isVirtual) return user.virtualOwnerUserId ?? null;

    return user.id;
  }

  /**
   * Альманах создан — `almanac_created` (§3.18), одна карточка на поход.
   *
   * «ОК» её закрывает, и следующая редакция уже не возвращает создание:
   * дальше идёт `almanac_changed`. Получатели приходят готовыми — активный
   * состав без организатора, который и создал альманах.
   */
  async upsertAlmanacCreated(
    manager: EntityManager,
    params: { tripId: string; recipientIds: readonly string[] },
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);
    if (recipients.length === 0) return [];

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'almanac_created',
      ...almanacCreatedText(),
      dedupKey: `almanac_created:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Новая редакция альманаха — `almanac_changed` (§3.19).
   *
   * Текст называет автора правки; имя похода не повторяется — его даёт
   * заголовок секции. Получатели, у которых ещё висит активная карточка
   * `almanac_created` этого похода, пропускаются: создание и первая правка
   * одному человеку не нужны двумя строками. Возвращаются те, кому карточка
   * действительно записана, — по ним вызывающий шлёт кадр после COMMIT.
   */
  async upsertAlmanac(
    manager: EntityManager,
    params: {
      tripId: string;
      authorUserId: string;
      recipientIds: readonly string[];
    },
  ): Promise<string[]> {
    const candidates = uniqueIds(params.recipientIds);
    if (candidates.length === 0) return [];

    const createdKey = `almanac_created:${params.tripId}`;
    const held = await manager.find(Notification, {
      where: {
        recipientUserId: In(candidates),
        kind: 'almanac_created',
        dedupKey: createdKey,
        archivedAt: IsNull(),
      },
      select: { recipientUserId: true },
    });
    const skip = new Set(held.map((row) => row.recipientUserId));
    const recipients = candidates.filter((id) => !skip.has(id));
    if (recipients.length === 0) return [];

    const author = await this.userSummary(manager, params.authorUserId);

    return this.notifyTripCards(manager, {
      tripId: params.tripId,
      kind: 'almanac_changed',
      ...almanacChangedText(author.displayName, author.gender),
      dedupKey: `almanac_changed:${params.tripId}`,
      recipientIds: recipients,
    });
  }

  /**
   * Перевод подтверждён или истёк — в архив.
   *
   * Возвращает получателей, чьи карточки изменились: кадр в поток шлёт
   * вызывающий после COMMIT.
   */
  async archiveCompensation(
    manager: EntityManager,
    compensationId: string,
    reason: Extract<ArchiveReason, 'confirmed' | 'expired72'>,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `UPDATE "notifications"
            SET "archived_at" = now(), "archived_reason" = $2, "updated_at" = now()
          WHERE "kind" = 'money_transfer'
            AND "compensation_id" = $1
            AND "archived_at" IS NULL
        RETURNING "recipient_user_id"`,
        [String(compensationId), reason],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Перевод отменён — карточка удаляется вместе с ним.
   *
   * Отмена действия в переписке («мой косяк») удаляет сообщение и действие,
   * но строка компенсации живёт своей жизнью; карточка про перевод, которого
   * больше нет, висела бы с кнопкой «Подтвердить». Поэтому уведомление
   * удаляем здесь, а не ждём каскада по компенсации.
   */
  async dropForCompensation(
    manager: EntityManager,
    compensationId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = 'money_transfer'
            AND "compensation_id" = $1
        RETURNING "recipient_user_id"`,
        [String(compensationId)],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Долг закрыт оплатой — запрос платежа в архив.
   *
   * Проверяется при чтении «Бухгалтерии» (и сразу после перевода): остаток
   * с учётом ожидающих считается там же, второго расчёта денег нет.
   */
  async archivePaymentRequestsFor(
    manager: EntityManager,
    tripId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `UPDATE "notifications"
            SET "archived_at" = now(), "archived_reason" = 'paid', "updated_at" = now()
          WHERE "kind" = 'payment_request'
            AND "trip_id" = $1
            AND "recipient_user_id" = $2
            AND "archived_at" IS NULL
        RETURNING "recipient_user_id"`,
        [tripId, userId],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Диалог прочитан — уведомление о нём исчезает (§14.2).
   *
   * Удаление, а не архив: следующее новое сообщение создаст карточку
   * заново, и это ровно то поведение, которое заказчик описал словами
   * «следующее новое сообщение создаёт его заново».
   */
  async closeForConversation(
    conversationId: string | number,
    userId: string,
  ): Promise<void> {
    const rows = returningRows<{ id: string }>(
      await this.dataSource.manager.query(
        `DELETE FROM "notifications"
          WHERE "conversation_id" = $1
            AND "recipient_user_id" = $2
            AND "kind" IN ('trip_chat', 'direct_chat')
        RETURNING "id"`,
        [String(conversationId), userId],
      ),
    );

    if (rows.length > 0) this.events.emitNotifications([userId]);
  }

  /**
   * Сигнал «перечитай уведомления» — в существующий поток на человека.
   *
   * Отдельного потока нет (§14.2): вид `notifications` едет по
   * `GET /api/conversations/events`, и клиент перечитывает обе секции.
   */
  emitChanged(recipientIds: string[]): void {
    this.events.emitNotifications(recipientIds);
  }

  // ─────────────────────────────── внутреннее ───────────────────────────────

  /**
   * Удалить карточки вида по ключу — всем или только перечисленным.
   *
   * Удаление, а не архив: «место нашлось» и «проблема исчезла» — это не
   * закрытие человеком, и след в архиве им не нужен (§2.4). Возвращаются
   * получатели, чьи строки реально ушли, — по ним вызывающий шлёт кадр
   * после COMMIT.
   */
  private async dropCards(
    manager: EntityManager,
    kind: NotificationKind,
    dedupKey: string,
    recipientIds?: readonly string[],
  ): Promise<string[]> {
    const only = recipientIds === undefined ? null : uniqueIds(recipientIds);

    if (only !== null && only.length === 0) return [];

    const rows = returningRows<{ recipient_user_id: string }>(
      await manager.query(
        `DELETE FROM "notifications"
          WHERE "kind" = $1
            AND "dedup_key" = $2
            ${only === null ? '' : 'AND "recipient_user_id" = ANY($3::uuid[])'}
        RETURNING "recipient_user_id"`,
        only === null
          ? [kind, dedupKey]
          : [kind, dedupKey, only],
      ),
    );

    return rows.map((row) => row.recipient_user_id);
  }

  /**
   * Записать одну и ту же карточку списку получателей.
   *
   * Дедупликация — ключом, не проверкой перед вставкой (§2.3): повторное
   * событие обновляет строку, а `ON CONFLICT` держит гонку двух вкладок.
   * Возвращаются получатели, чтобы вызывающий после COMMIT разослал кадр
   * «перечитай уведомления» ровно им.
   */
  private async notifyTripCards(
    manager: EntityManager,
    params: {
      tripId: string;
      kind: NotificationKind;
      dedupKey: string;
      recipientIds: readonly string[];
      subjectUserId?: string | null;
    } & NotificationText,
  ): Promise<string[]> {
    const recipients = uniqueIds(params.recipientIds);

    for (const recipientId of recipients) {
      await this.upsert(manager, {
        recipientUserId: recipientId,
        kind: params.kind,
        title: params.title,
        announce: params.announce,
        body: params.body,
        dedupKey: params.dedupKey,
        tripId: params.tripId,
        subjectUserId: params.subjectUserId ?? null,
      });
    }

    return recipients;
  }

  /**
   * Имя и пол человека для текста карточки.
   *
   * Пол берётся из профиля (`users.gender`); `null` остаётся для строки,
   * вставленной в обход профиля, и текст получает форму «сделал(а)».
   */
  private async userSummary(
    manager: EntityManager,
    userId: string,
  ): Promise<{ displayName: string; gender: UserGender | null; avatarUrl: string | null }> {
    const user = await manager.findOne(User, { where: { id: userId } });

    return {
      displayName: user?.displayName ?? 'Участник',
      gender: user?.gender ?? null,
      avatarUrl: user?.avatarUrl ?? null,
    };
  }

  private async toDto(
    manager: EntityManager,
    row: Notification,
    declinedTrips: ReadonlySet<string>,
    mentions: MentionPreview,
  ): Promise<NotificationDto> {
    const isChat = CHAT_KINDS.includes(row.kind) && row.conversationId !== null;

    const unreadCount = isChat
      ? await this.unreadCount(manager, row.conversationId!, row.recipientUserId)
      : null;

    const preview = isChat
      ? await this.previewOf(manager, row.conversationId!, mentions)
      : [];

    /**
     * Токены в тексте карточки — именами (02.12.2026).
     *
     * `announce` хранится в `notifications` копией текста сообщения, поэтому
     * `[[object:716]]` доходил до свёрнутой карточки колонки и мобильной
     * панели. Тексты в базе не переписываем: карточка должна показывать
     * актуальное имя, а не то, что было в момент создания уведомления.
     */
    await mentions.resolve(manager, [row.announce, row.body]);

    const announce = mentions.render(row.announce || row.body);
    const body = mentions.render(row.body);

    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      // Старое поле миграция заполняет из `body`; пустая строка возможна
      // только у строки, вставленной в обход миграции, — отдаём `body`.
      announce,
      body,
      conversationId: row.conversationId,
      tripId: row.tripId,
      geoObjectId: row.geoObjectId,
      compensationId: row.compensationId,
      subjectUserId: row.subjectUserId,
      subjectName: row.subjectUser?.displayName ?? null,
      subjectAvatarUrl: row.subjectUser?.avatarUrl ?? null,
      unreadCount,
      /**
       * Ушёл ли смотрящий из похода — только для перевода (25.11.2026).
       * «Бухгалтерия» ему закрыта (`assertParticipant`), а подтвердить
       * получение он теперь может прямо в карточке: клиент по этому флагу
       * объясняет, почему кнопка здесь, а не во вкладке.
       */
      viewerDeclined:
        row.kind === 'money_transfer' && row.tripId !== null
          ? declinedTrips.has(row.tripId)
          : null,
      preview,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * Походы, из которых смотрящий вышел (`declined`).
   *
   * Считается для списка целиком, а не для каждой карточки: походов
   * у человека немного, но лишний запрос на каждое уведомление — это та же
   * N+1, которую здесь уже даёт непрочитанное у чатов.
   */
  private async declinedTripsOf(
    manager: EntityManager,
    userId: string,
    rows: readonly Notification[],
  ): Promise<Set<string>> {
    const tripIds = [
      ...new Set(
        rows
          .filter((row) => row.kind === 'money_transfer' && row.tripId !== null)
          .map((row) => row.tripId!),
      ),
    ];
    if (tripIds.length === 0) return new Set();

    const participants = await manager.find(TripParticipant, {
      where: { userId, tripId: In(tripIds), status: 'declined' },
    });

    return new Set(participants.map((participant) => participant.tripId));
  }

  /**
   * Кому доступен диалог, кроме автора.
   *
   * Личный — второй человек пары. Чат похода — состав похода без
   * отказавшихся (`declined`) и без «виртуальных» людей: у них нет
   * аккаунта, войти в приложение им нечем. Заглушённый диалог
   * (`conversation_members.muted_at`) уведомлений не даёт — та же галочка,
   * что гасила ленту.
   */
  private async chatRecipients(
    manager: EntityManager,
    conversation: Conversation,
    senderId: string,
  ): Promise<string[]> {
    let candidates: string[];

    if (conversation.kind === 'direct') {
      candidates = [conversation.directA, conversation.directB].filter(
        (id): id is string => Boolean(id) && id !== senderId,
      );
    } else {
      if (!conversation.tripId) return [];

      // Активный состав без автора и виртуальных (§4.1): `invited` ещё
      // не участник, `declined` уже нет.
      candidates = await this.tripAudience(manager, conversation.tripId, {
        actorUserId: senderId,
      });
    }

    if (candidates.length === 0) return [];

    const members = await manager.find(ConversationMember, {
      where: { conversationId: conversation.id, userId: In(candidates) },
    });
    const muted = new Set(
      members.filter((row) => row.mutedAt !== null).map((row) => row.userId),
    );

    return [...new Set(candidates)].filter((id) => !muted.has(id));
  }

  /**
   * Вставка с дедупликацией.
   *
   * `ON CONFLICT` по `(recipient_user_id, dedup_key)` — единственный
   * способ не завести две карточки при двух одновременных событиях:
   * проверка «прочитай и вставь» на READ COMMITTED этого не умеет
   * (та же грабля, что у альманаха 24.11.2026).
   *
   * Повторное событие **снимает архив**: новая редакция альманаха или
   * повторная просьба о платеже делают карточку активной снова. Для
   * перевода это недостижимо: ключ содержит id компенсации, а она одна.
   */
  private async upsert(
    manager: EntityManager,
    insert: NotificationInsert,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO "notifications" (
         "recipient_user_id", "kind", "title", "announce", "body", "dedup_key",
         "conversation_id", "trip_id", "compensation_id"
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT ("recipient_user_id", "dedup_key") DO UPDATE
         SET "title" = EXCLUDED."title",
             "announce" = EXCLUDED."announce",
             "body" = EXCLUDED."body",
             "conversation_id" = EXCLUDED."conversation_id",
             "trip_id" = EXCLUDED."trip_id",
             "compensation_id" = EXCLUDED."compensation_id",
             "archived_at" = NULL,
             "archived_reason" = NULL,
             "updated_at" = now()`,
      [
        insert.recipientUserId,
        insert.kind,
        insert.title,
        insert.announce,
        insert.body,
        insert.dedupKey,
        insert.conversationId ?? null,
        insert.tripId ?? null,
        insert.compensationId ?? null,
      ],
    );

    /**
     * Кандидат заявки — отдельным UPDATE (28.11.2026).
     *
     * Колонка нужна только `participant_request`; тянуть её в общий INSERT
     * значило бы добавить десятый параметр всем видам и переписать полсотни
     * проверок ради одного. Две строки на организатора дешевле.
     */
    if (insert.subjectUserId) {
      await manager.query(
        `UPDATE "notifications"
            SET "subject_user_id" = $3
          WHERE "recipient_user_id" = $1
            AND "dedup_key" = $2`,
        [insert.recipientUserId, insert.dedupKey, insert.subjectUserId],
      );
    }

    if (insert.geoObjectId) {
      await manager.query(
        `UPDATE "notifications"
            SET "geo_object_id" = $3
          WHERE "recipient_user_id" = $1
            AND "dedup_key" = $2`,
        [insert.recipientUserId, insert.dedupKey, insert.geoObjectId],
      );
    }
  }

  /**
   * Последние сообщения карточки чата — до трёх, каждое до 300 символов.
   *
   * Берём из `messages`, а не храним в уведомлении: сообщение могли
   * переписать (автосогласие), и копия в карточке разошлась бы с чатом.
   */
  private async previewOf(
    manager: EntityManager,
    conversationId: string,
    mentions: MentionPreview,
  ): Promise<NotificationPreviewDto[]> {
    const rows = (await manager.query(
      `SELECT m."id", m."body", m."sender_id", m."created_at", u."display_name"
         FROM "messages" m
         LEFT JOIN "users" u ON u."id" = m."sender_id"
        WHERE m."conversation_id" = $1
        ORDER BY m."id" DESC
        LIMIT $2`,
      [conversationId, NOTIFICATION_PREVIEW_LIMIT],
    )) as Array<{
      id: string;
      body: string;
      sender_id: string | null;
      created_at: Date | string;
      display_name: string | null;
    }>;

    /**
     * Имена вместо токенов — **до** обрезки (02.12.2026).
     *
     * `previewText` режет по 300 символам; если токен стоит на границе,
     * после обрезки от него останется `[[object:71`, и заменить будет
     * нечего. Поэтому сначала humanize, потом уже режем.
     */
    await mentions.resolve(
      manager,
      rows.map((row) => row.body),
    );

    return rows.reverse().map((row) => ({
      id: String(row.id),
      body: previewText(mentions.render(row.body)),
      senderId: row.sender_id,
      senderName: row.display_name,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }

  /**
   * Непрочитанное в диалоге — по тому же правилу, что счётчик ленты.
   *
   * `last_read_at` пуст у чата, который ни разу не открывали; тогда отсчёт
   * идёт с момента вступления в поход (`trip_participants.created_at`),
   * иначе на старом походе карточка показала бы сотни сообщений.
   */
  private async unreadCount(
    manager: EntityManager,
    conversationId: string,
    userId: string,
  ): Promise<number> {
    const rows = (await manager.query(
      `SELECT count(*)::int AS "count"
         FROM "messages" m
         LEFT JOIN "conversation_members" cm
           ON cm."conversation_id" = m."conversation_id"
          AND cm."user_id" = $2
        WHERE m."conversation_id" = $1
          AND m."sender_id" IS NOT NULL
          AND m."sender_id" <> $2
          AND m."created_at" > COALESCE(
            cm."last_read_at",
            (SELECT tp."created_at"
               FROM "trip_participants" tp
               JOIN "conversations" c ON c."trip_id" = tp."trip_id"
              WHERE c."id" = $1 AND tp."user_id" = $2),
            '-infinity'::timestamptz
          )`,
      [conversationId, userId],
    )) as Array<{ count: number }>;

    return rows[0]?.count ?? 0;
  }
}

/** Все виды уведомлений — для проверок и Swagger. */
export const ALL_NOTIFICATION_KINDS = NOTIFICATION_KINDS;

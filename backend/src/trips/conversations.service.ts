import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, Not } from 'typeorm';

import {
  ConversationDto,
  ConversationListDto,
  ConversationMessageQueryDto,
  ConversationPeerDto,
  type EditConversationMessageDto,
  type OpenDirectDto,
  type SendConversationMessageDto,
} from './dto/conversation.dto';
import {
  TripMessageDto,
  type TripMessageListDto,
} from './dto/message.dto';
import { MessageActionDto } from './dto/message-action.dto';
import { Conversation } from './entities/conversation.entity';
import { ConversationMember } from './entities/conversation-member.entity';
import { Message } from './entities/message.entity';
import { Trip } from './entities/trip.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import { ConversationEventsService } from './conversation-events.service';
import { MentionPreview } from './mention-preview';
import { NotificationsService } from './notifications.service';
import { tripNameOf } from './trip-name';
import { User } from '../users/entities/user.entity';

/** Сколько сообщений диалога отдаём по умолчанию — как у чатов похода. */
const DEFAULT_CONVERSATION_PAGE_SIZE = 50;

/**
 * Диалоги человека: походные чаты и личные — в одном списке.
 *
 * Список нужен конвертику в шапке: «что новое и где». Правила доступа
 * разные (личный — по составу, походный — по составу похода), поэтому
 * список собирается **двумя запросами и склейкой в памяти**, а не одним
 * хитрым UNION: диалогов у человека единицы, а читаемость важнее.
 *
 * Непрочитанное считается по `last_read_at`, а не хранится числом:
 * счётчик-поле разошёлся бы с сообщениями при первой же правке.
 *
 * Участник со статусом `declined` в чат участников не попадает: он
 * «не участник», и это единственное место, где статус влияет на доступ
 * к чтению.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly dataSource: DataSource,
    /**
     * Канал событий переписки (24.11.2026). Публикация — здесь, а не
     * в контроллере: событие должно уйти только после того, как сообщение
     * легло в базу, а отметить прочитанным значит знать состав диалога.
     */
    private readonly events: ConversationEventsService,
    /**
     * Уведомления правой панели (24.11.2026): новое сообщение даёт карточку
     * «об этом чате», прочтение — убирает её. Логика самих карточек живёт
     * в `NotificationsService`, здесь только вызовы.
     */
    private readonly notifications: NotificationsService,
  ) {}

  /** Диалоги, которые видит человек, с последним сообщением и непрочитанным. */
  async listMine(userId: string): Promise<ConversationListDto> {
    const manager = this.dataSource.manager;

    // Личные — по составу диалога.
    const memberRows = await manager.find(ConversationMember, {
      where: { userId },
    });

    // Походные — по составу похода, кроме отказавшихся.
    const participation = await manager.find(TripParticipant, {
      where: { userId, status: Not('declined') },
    });

    const conversations: Conversation[] = [];

    if (memberRows.length > 0) {
      conversations.push(
        ...(await manager.find(Conversation, {
          where: { id: In(memberRows.map((row) => row.conversationId)) },
        })),
      );
    }

    if (participation.length > 0) {
      const tripIds = participation.map((row) => row.tripId);
      conversations.push(
        ...(await manager.find(Conversation, {
          where: { tripId: In(tripIds) },
        })),
      );
    }

    /**
     * Один диалог — одна строка.
     *
     * Чат похода попадает в обе выборки, как только у человека появляется
     * строка состава: её создают отметка прочтения и галочка «Уведомлять».
     * Без склейки по id лента показала бы такой чат дважды, а бейдж посчитал
     * бы непрочитанное два раза (на живом стенде 23.11.2026: 17 диалогов
     * вместо 9, потому что восемь чатов похода уже были отмечены).
     */
    const unique = [...new Map(conversations.map((row) => [row.id, row])).values()];

    // Названия походов одним запросом: «Чат бухгалтерии» без названия
    // похода не говорит, куда идти.
    const tripTitles = await this.tripTitlesOf(manager, unique);

    /**
     * Подписи упоминаний — один кеш на весь ответ (02.12.2026).
     *
     * В `lastMessage.body` лежит токен `[[object:716]]`, а строка ленты
     * должна показать «Витязь». Кеш общий на список: одно и то же
     * упоминание в разных диалогах спрашивается у базы один раз.
     */
    const mentions = new MentionPreview();

    const dtos: ConversationDto[] = [];

    for (const conversation of unique) {
      dtos.push(
        await this.buildDto(manager, conversation, {
          viewerId: userId,
          member:
            memberRows.find(
              (row) => row.conversationId === conversation.id,
            ) ?? null,
          participation,
          tripTitles,
          mentions,
        }),
      );
    }

    // Свежие сверху; пустые — в конце, чтобы не занимать первый экран.
    dtos.sort((a, b) => {
      const left = a.lastMessage?.createdAt ?? '';
      const right = b.lastMessage?.createdAt ?? '';
      return right.localeCompare(left);
    });

    return { conversations: dtos };
  }

  /**
   * Один диалог — то же, что строка списка, но без остальных.
   *
   * Экран диалога (`/messages/:id`) открывается по прямой ссылке и о
   * диалоге не знает ничего, кроме id: ему нужны подпись, собеседник,
   * название похода и состояние галочки. Отдаём ту же `ConversationDto`,
   * что и список, — иначе экран и лента разошлись бы в трактовке
   * непрочитанного.
   *
   * Отдельной проверки доступа здесь нет: её делает `accessible()`,
   * то есть состав диалога или состав похода.
   */
  async getOne(
    userId: string,
    conversationId: number,
  ): Promise<ConversationDto> {
    const manager = this.dataSource.manager;
    const conversation = await this.accessible(
      manager,
      userId,
      conversationId,
    );

    const member = await manager.findOne(ConversationMember, {
      where: { conversationId: conversation.id, userId },
    });

    const participation = await manager.find(TripParticipant, {
      where: { userId, status: Not('declined') },
    });

    const tripTitles = await this.tripTitlesOf(manager, [conversation]);

    return this.buildDto(manager, conversation, {
      viewerId: userId,
      member,
      participation,
      tripTitles,
      mentions: new MentionPreview(),
    });
  }

  /**
   * Открыть личный диалог — существующий или новый.
   *
   * Пара хранится отсортированной (`direct_a < direct_b`), поэтому повторный
   * запрос в любую сторону находит тот же диалог. Оба участника сразу
   * попадают в `conversation_members`: для личного диалога состав — это и
   * есть доступ.
   *
   * **Общий поход не требуется** (с 01.12.2026, заказчик: «написать
   * сообщение» любому человеку из профиля). Поэтому организатор и кандидат
   * в заявке тоже открывают диалог, пока заявка висит: заявитель ещё не
   * в составе, но это обычный личный чат, а не чат похода. После `accept`
   * он становится участником — правило не меняется; после `decline` или
   * отзыва заявки остаётся то же самое право, что у любого человека.
   * Отдельной проверки «есть заявка» не нужно: она была бы уже правила,
   * а не шире него. См. e2e «организатор открывает личный диалог
   * с заявителем до общего похода».
   */
  async openDirect(userId: string, dto: OpenDirectDto): Promise<ConversationDto> {
    if (dto.userId === userId) {
      throw new BadRequestException('Диалог с самим собой не нужен');
    }

    return this.dataSource.transaction(async (manager) => {
      const [a, b] = [userId, dto.userId].sort();

      let conversation = await manager.findOne(Conversation, {
        where: { kind: 'direct', directA: a, directB: b },
      });

      if (!conversation) {
        conversation = await manager.save(
          manager.create(Conversation, {
            kind: 'direct',
            directA: a,
            directB: b,
          }),
        );

        await manager.insert(ConversationMember, [
          { conversationId: conversation.id, userId: a },
          { conversationId: conversation.id, userId: b },
        ]);
      } else {
        // Диалог мог быть создан раньше без строк состава — чиним.
        for (const memberId of [a, b]) {
          await manager
            .createQueryBuilder()
            .insert()
            .into(ConversationMember)
            .values({ conversationId: conversation.id, userId: memberId })
            .orIgnore()
            .execute();
        }
      }

      const peer = await this.peerOf(manager, conversation, userId);

      return ConversationDto.from(conversation, {
        peer,
        lastMessage: null,
        unreadCount: 0,
        viewerId: userId,
      });
    });
  }

  /**
   * Скрыть личный чат из раздела «Сообщения» или вернуть его (02.12.2026).
   *
   * Отметка живёт в строке состава, рядом с `last_read_at` и `muted_at`, но
   * значит другое: «не показывай строку, пока не придёт новое сообщение».
   * Поэтому `hidden_at` не трогает ни прочтение, ни уведомления: скрытый
   * чат с непрочитанным всё равно показывается, а после прочтения снова
   * прячется — это правило клиента, а сервер хранит только саму отметку.
   *
   * Скрывать можно только личный диалог: список правой колонки — про p2p,
   * у чатов похода местом в интерфейсе управляют вкладки похода.
   */
  async setHidden(
    userId: string,
    conversationId: number,
    hidden: boolean,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.accessible(
        manager,
        userId,
        conversationId,
      );

      if (conversation.kind !== 'direct') {
        throw new BadRequestException('Скрывать можно только личный чат');
      }

      const existing = await manager.findOne(ConversationMember, {
        where: { conversationId: conversation.id, userId },
      });

      if (existing) {
        existing.hiddenAt = hidden ? new Date() : null;
        await manager.save(existing);
        return;
      }

      await manager.insert(ConversationMember, {
        conversationId: conversation.id,
        userId,
        hiddenAt: hidden ? new Date() : null,
      });
    });
  }

  /** Отметить диалог прочитанным: `last_read_at = now`. */
  async markRead(userId: string, conversationId: number): Promise<void> {
    const recipients = await this.dataSource.transaction(async (manager) => {
      const conversation = await this.accessible(manager, userId, conversationId);

      const existing = await manager.findOne(ConversationMember, {
        where: { conversationId: conversation.id, userId },
      });

      if (existing) {
        existing.lastReadAt = new Date();
        await manager.save(existing);
        return this.participantsOf(manager, conversation);
      }

      // Для чата похода строки состава могло не быть — она ленивая.
      await manager.insert(ConversationMember, {
        conversationId: conversation.id,
        userId,
        lastReadAt: new Date(),
      });

      return this.participantsOf(manager, conversation);
    });

    /**
     * Отметка прочтения — второе событие переписки (24.11.2026).
     *
     * Без него «Прочитано» у автора сообщения появлялось бы только после
     * перезагрузки или следующего опроса: метка лежит в
     * `conversation_members` и в ленте не видна. Шлём после транзакции:
     * событие «прочитано» до коммита было бы неправдой.
     */
    this.events.emitRead(recipients, String(conversationId), userId);

    /**
     * Открыли чат — карточка уведомления исчезает (§14.2).
     *
     * Удаление без архива: следующее новое сообщение создаст её заново.
     * Своё событие `notifications` уходит только если строка была —
     * иначе панель перечитывалась бы на каждое открытие чата впустую.
     */
    await this.notifications.closeForConversation(conversationId, userId);
  }

  /**
   * Отметить чат похода прочитанным (28.11.2026).
   *
   * `markRead` сюда не подходит: он проверяет доступ через `accessible`,
   * а гость публичного похода не в составе диалога — в гостевой чат он
   * читает и пишет ручками похода. Право уже проверено вызывающим
   * (`TripsService.findChatForUser`), здесь — только отметка и закрытие
   * карточки уведомления: пока сообщение видно на экране, карточка
   * «новое сообщение в этом чате» — ложная тревога.
   *
   * Строки состава у гостя может не быть: `conversation_members` для
   * чатов похода ленивая. Поэтому сначала `orIgnore`-вставка, затем
   * обновление — вместо «прочитай и вставь», которое на двух вкладках
   * ловило бы конфликт уникального ключа.
   *
   * **Событие `read` теперь шлём** (02.12.2026). Решение 27.11.2026 «у чатов
   * похода подписи „Прочитано“ нет, кадр лишний» отменено: от прочтения
   * зависит, зафиксировано ли сообщение, и без кадра карандаш у автора
   * исчезал бы только после F5. Кадр — сигнал без DTO, цена — один кадр
   * на открытие чата; у публичного гостевого чата состав диалога не равен
   * читателям (гость не в составе), поэтому он рассылается всем, как
   * и сообщения в нём (`messageAudience`).
   */
  async markChatRead(conversationId: string, userId: string): Promise<void> {
    const manager = this.dataSource.manager;
    const at = new Date();

    await manager
      .createQueryBuilder()
      .insert()
      .into(ConversationMember)
      .values({ conversationId, userId, lastReadAt: at })
      .orIgnore()
      .execute();

    await manager.update(
      ConversationMember,
      { conversationId, userId },
      { lastReadAt: at },
    );

    const conversation = await manager.findOne(Conversation, {
      where: { id: conversationId },
    });

    if (conversation) {
      const audience = await this.messageAudience(manager, conversation);

      if (audience.tripId !== null) {
        this.events.emitPublicRead(conversation.id, audience.tripId, userId);
      } else {
        this.events.emitRead(audience.recipientIds, conversation.id, userId);
      }
    }

    await this.notifications.closeForConversation(conversationId, userId);
  }

  /**
   * Сообщения диалога страницей — от старых к новым.
   *
   * Тот же курсор и то же правило, что у чатов похода: листаем по `id`,
   * потому что две записи с одинаковым `created_at` — обычное дело,
   * и страница на дате либо зациклилась бы, либо теряла сообщения.
   * В ответе порядок хронологический: лента читается сверху вниз.
   */
  async listMessages(
    userId: string,
    conversationId: number,
    query: ConversationMessageQueryDto,
  ): Promise<TripMessageListDto> {
    const manager = this.dataSource.manager;
    const conversation = await this.accessible(
      manager,
      userId,
      conversationId,
    );
    const limit = query.limit ?? DEFAULT_CONVERSATION_PAGE_SIZE;

    const qb = manager
      .createQueryBuilder(Message, 'message')
      .leftJoinAndSelect('message.sender', 'sender')
      .leftJoinAndSelect('message.action', 'action')
      .where('message.conversationId = :conversationId', {
        conversationId: conversation.id,
      })
      // Имя свойства, а не колонки: при `take` TypeORM пересобирает
      // ORDER BY и ищет колонку через `findColumnWithPropertyPath`.
      .orderBy('message.id', 'DESC')
      .take(limit + 1);

    if (query.before !== undefined) {
      qb.andWhere('message.id < :before', { before: query.before });
    }

    const rows = await qb.getMany();
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    page.reverse();

    return {
      messages: page.map((row) => TripMessageDto.from(row, userId)),
      hasMore,
    };
  }

  /**
   * Отправить сообщение в диалог.
   *
   * Право писать здесь не отдельное: доступ к диалогу и есть право
   * писать. Гость публичного похода читает гостевой чат по другой ручке
   * (`GET /trips/:id/messages`), и в ленте у него этого диалога нет.
   *
   * Текст обрезается по краям и пустым быть не может: сообщение из одних
   * пробелов неотличимо от пустого, а в ленте выглядит как сбой вёрстки.
   */
  async sendMessage(
    userId: string,
    conversationId: number,
    dto: SendConversationMessageDto,
  ): Promise<TripMessageDto> {
    const manager = this.dataSource.manager;
    const conversation = await this.accessible(
      manager,
      userId,
      conversationId,
    );

    const body = dto.body.trim();
    if (body.length === 0) {
      throw new BadRequestException('Сообщение не может состоять из пробелов');
    }

    const sender = await manager.findOne(User, { where: { id: userId } });
    if (!sender) {
      throw new NotFoundException('Пользователь не найден');
    }

    const saved = await manager.save(
      manager.create(Message, {
        conversationId: conversation.id,
        senderId: userId,
        body,
      }),
    );
    saved.sender = sender;

    /**
     * Событие «новое сообщение» — уже после вставки (24.11.2026).
     *
     * Получатели — состав диалога: у личного это пара участников, у чата
     * похода — состав похода без отказавшихся. Исключение — гостевой чат
     * публичного похода: его видит любой, и событие идёт всем подключённым
     * (`messageAudience`, 27.11.2026). Автору тоже уходит: у него может быть
     * вторая вкладка, и «своё» там узнаётся по `actorId`.
     */
    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessage(
        conversation.id,
        audience.tripId,
        userId,
      );
    } else {
      this.events.emitMessage(audience.recipientIds, conversation.id, userId);
    }

    /**
     * Карточка уведомления — после сообщения (24.11.2026, §14).
     *
     * Уведомление не заменяет сообщение в этом шаге: старая лента ещё
     * читает `messages`, панель уведомлений — новую таблицу (двойная
     * запись). Дедупликация — по диалогу, так что пять сообщений подряд
     * обновят одну карточку.
     */
    await this.notifications.notifyChatMessage(conversation.id, userId, body);

    return TripMessageDto.from(saved, userId);
  }

  /**
   * Оповестить участников диалога о новом сообщении.
   *
   * Сообщение в чат похода умеет писать ещё и `TripsService`
   * (`POST /trips/:id/messages` — им пользуется вкладка чата похода).
   * Логика получателей должна быть одна, поэтому путь через «Трипсы»
   * зовёт этот метод, а не считает состав сам: иначе личный диалог и чат
   * похода разошлись бы в том, кому слать событие.
   */
  async notifyMessage(conversationId: string, actorId: string): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await manager.findOne(Conversation, {
      where: { id: conversationId },
    });

    if (!conversation) return;

    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessage(conversation.id, audience.tripId, actorId);
    } else {
      this.events.emitMessage(audience.recipientIds, conversation.id, actorId);
    }
  }

  /**
   * Системное сообщение в чате похода — тот же сигнал, что у обычного
   * (28.11.2026).
   *
   * Заказчик: «такие системные сообщения в чатах равны обычным сообщениям
   * в плане SSE». Автора у строки нет, поэтому `actorId` пуст: «своё
   * действие» тут не различается, перечитать должны все, включая того,
   * кто это событие вызвал.
   */
  async notifySystemMessage(conversationId: string): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await manager.findOne(Conversation, {
      where: { id: conversationId },
    });

    if (!conversation) return;

    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessage(conversation.id, audience.tripId, '');
    } else {
      this.events.emitMessage(audience.recipientIds, conversation.id, '');
    }
  }

  /** Системную строку переписали (список приглашённых) — всем участникам. */
  async notifySystemMessageUpdated(
    conversationId: string,
    message: { id: string; body: string },
  ): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await manager.findOne(Conversation, {
      where: { id: conversationId },
    });

    if (!conversation) return;

    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessageUpdated(conversation.id, audience.tripId, message);
    } else {
      this.events.emitMessageUpdated(audience.recipientIds, conversation.id, message);
    }
  }

  /** Системная строка исчезла (приглашение закрыли все) — убрать из чата. */
  async notifySystemMessageDeleted(
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await manager.findOne(Conversation, {
      where: { id: conversationId },
    });

    if (!conversation) return;

    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessageDeleted(
        conversation.id,
        audience.tripId,
        messageId,
        '',
      );
    } else {
      this.events.emitMessageDeleted(
        audience.recipientIds,
        conversation.id,
        messageId,
        '',
      );
    }
  }

  /**
   * Отредактировать своё сообщение в личном диалоге или чате похода (25.11.2026).
   *
   * Права проверяются здесь, а не в контроллере: `accessible()` — тот же
   * вход, что у чтения и отправки, а сверх него сообщение должно быть
   * **своим**. Системное (`sender_id IS NULL`) не правится никогда: это
   * история событий, а не реплика человека. Сообщение с денежным действием
   * тоже не правится — текст уведомления о переводе человеку не принадлежит,
   * и подменить его значило бы поменять условия денег.
   */
  async editMessage(
    userId: string,
    conversationId: number,
    messageId: string,
    dto: EditConversationMessageDto,
  ): Promise<TripMessageDto> {
    const manager = this.dataSource.manager;
    const conversation = await this.accessible(
      manager,
      userId,
      conversationId,
    );

    return this.editMessageIn(conversation, userId, messageId, dto.body);
  }

  /**
   * Ядро правки — для обоих входов: `/conversations/:id/...` и
   * `/trips/:id/...`.
   *
   * Второй вход нужен гостю публичного похода: он пишет в гостевой чат, но
   * строки состава у него нет, и `accessible()` ответил бы ему 403.
   * `TripsService` находит чат по паре «поход + вид» (там же проверка
   * доступа гостя) и зовёт этот метод — проверка «моё ли сообщение»
   * остаётся одна на оба входа.
   */
  async editMessageIn(
    conversation: Conversation,
    userId: string,
    messageId: string,
    body: string,
  ): Promise<TripMessageDto> {
    const value = body.trim();
    if (value.length === 0) {
      throw new BadRequestException('Сообщение не может состоять из пробелов');
    }

    const manager = this.dataSource.manager;
    const message = await this.ownMessage(
      manager,
      conversation,
      userId,
      messageId,
    );

    // Тот же текст — не ошибка, но и события нет: переписывать нечего.
    // Время правки тоже не двигаем: «изменено» значит «текст другой»,
    // а не «автор нажал «Сохранить»».
    if (message.body === value) return TripMessageDto.from(message, userId);

    message.body = value;
    /**
     * Время правки — отдельной колонкой (25.11.2026).
     *
     * `created_at` не трогаем: он задаёт порядок переписки и курсор `before`,
     * и правка переставила бы сообщение в конец беседы. `edited_at`
     * обновляется на каждой правке, чтобы «изменено» показывало последнюю.
     */
    message.editedAt = new Date();
    await manager.save(message);

    /**
     * Кадр `message_updated` — после записи (24.11.2026, вид уже был).
     *
     * `actorId` — человек, а не пустая строка: правивший уже получил новый
     * текст ответом ручки, и второй раз ему его применять не нужно. Для
     * собеседника это обычное чужое действие, и открытая переписка
     * заменит тело строки без перезагрузки. Вместе с телом едет `editedAt`:
     * «изменено» — часть строки, и отдельный запрос за временем не нужен.
     */
    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessageUpdated(
        conversation.id,
        audience.tripId,
        {
          id: message.id,
          body: message.body,
          editedAt: message.editedAt.toISOString(),
        },
        userId,
      );
    } else {
      this.events.emitMessageUpdated(
        audience.recipientIds,
        conversation.id,
        {
          id: message.id,
          body: message.body,
          editedAt: message.editedAt.toISOString(),
        },
        userId,
      );
    }

    return TripMessageDto.from(message, userId);
  }

  /**
   * Удалить своё сообщение — физически (25.11.2026).
   *
   * **Почему без пометки «удалено».** Заказчик просил «удалить», а не
   * «скрыть»: оставленная строка «сообщение удалено» занимает место в
   * переписке и продолжает считаться непрочитанной у собеседника, хотя
   * читать в ней нечего. Физическое удаление не требует миграции, а
   * `unreadCount` считается по строкам `messages` — после удаления он сам
   * становится честным. Листание по `id` разрыва не замечает: курсор
   * `before` — это «всё, что меньше id», и пропавшая строка просто
   * не встретится.
   *
   * «Прочитано» не ломается: метка живёт на диалог, а не на сообщение;
   * после удаления последнего своего сообщения «Прочитано» переезжает на
   * предыдущее — оно тоже прочитано, если собеседник дочитал до удалённого.
   */
  async deleteMessage(
    userId: string,
    conversationId: number,
    messageId: string,
  ): Promise<void> {
    const manager = this.dataSource.manager;
    const conversation = await this.accessible(
      manager,
      userId,
      conversationId,
    );

    return this.deleteMessageIn(conversation, userId, messageId);
  }

  /** Ядро удаления — те же два входа, что у правки. */
  async deleteMessageIn(
    conversation: Conversation,
    userId: string,
    messageId: string,
  ): Promise<void> {
    const manager = this.dataSource.manager;
    const message = await this.ownMessage(
      manager,
      conversation,
      userId,
      messageId,
    );

    const result = await manager.delete(Message, {
      id: message.id,
      conversationId: conversation.id,
    });

    // Строку нашли мгновением раньше, но параллельный DELETE мог её
    // забрать: честнее ответить 404, чем разослать событие о несуществующем.
    if (!result.affected) {
      throw new NotFoundException('Сообщение не найдено');
    }

    const audience = await this.messageAudience(manager, conversation);

    if (audience.tripId !== null) {
      this.events.emitPublicMessageDeleted(
        conversation.id,
        audience.tripId,
        message.id,
        userId,
      );
    } else {
      this.events.emitMessageDeleted(
        audience.recipientIds,
        conversation.id,
        message.id,
        userId,
      );
    }
  }

  /**
   * Найти сообщение для правки и удаления и проверить, что оно своё.
   *
   * Порядок отказов важен: сначала «есть ли такое сообщение в этом
   * диалоге» (404), потом «моё ли» (403) — чужое сообщение не должно
   * превращаться в «не найдено» только потому, что его автор другой.
   * Системное сообщение — тоже 403: у него нет автора, и разрешать его
   * править некому.
   *
   * **Правило фиксации (02.12.2026).** Править и удалять можно только
   * непрочитанное: прочитал хоть один человек — текст зафиксирован навсегда.
   * Отметка прочтения живёт на диалог, поэтому «прочитано» — это всё, что
   * создано не позже последнего `last_read_at` другого участника. Автор
   * читателем не считается: иначе своё сообщение фиксировалось бы в момент
   * отправки. Проверка стоит **на сервере** и на обоих входах
   * (`/conversations/...` и `/trips/...`) — иначе правило обходится запросом.
   * Отказ `409`, а не `403`: сообщение своё, но момент упущен.
   */
  private async ownMessage(
    manager: EntityManager,
    conversation: Conversation,
    userId: string,
    messageId: string,
  ): Promise<Message> {
    const message = await manager.findOne(Message, {
      where: { id: String(messageId), conversationId: conversation.id },
      relations: { sender: true, action: true },
    });

    if (!message) {
      throw new NotFoundException('Сообщение не найдено');
    }

    if (message.senderId === null) {
      throw new ForbiddenException('Системное сообщение изменить нельзя');
    }

    if (message.senderId !== userId) {
      throw new ForbiddenException('Можно менять только своё сообщение');
    }

    if (message.actionId !== null) {
      throw new ForbiddenException('Денежное сообщение менять нельзя');
    }

    const readByOthers = await this.lastReadByOthers(
      manager,
      conversation.id,
      userId,
    );

    if (readByOthers !== null && message.createdAt <= readByOthers) {
      throw new ConflictException('Сообщение уже прочитано — изменить нельзя');
    }

    return message;
  }

  /**
   * Заглушить или вернуть уведомления по диалогу.
   *
   * Строки состава у чата похода может не быть — создаём её здесь же:
   * настройка живёт в ней. `last_read_at` не трогаем: выключение
   * уведомлений не делает диалог прочитанным.
   */
  async setMuted(
    userId: string,
    conversationId: number,
    muted: boolean,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.accessible(
        manager,
        userId,
        conversationId,
      );

      const existing = await manager.findOne(ConversationMember, {
        where: { conversationId: conversation.id, userId },
      });

      if (existing) {
        existing.mutedAt = muted ? new Date() : null;
        await manager.save(existing);
        return;
      }

      await manager.insert(ConversationMember, {
        conversationId: conversation.id,
        userId,
        mutedAt: muted ? new Date() : null,
      });
    });
  }

  /**
   * Собрать DTO одного диалога: последнее сообщение, непрочитанное,
   * собеседник и отметка прочтения.
   *
   * Отдельным методом, потому что это нужно двум ручкам — списку и экрану
   * одного диалога. Второй расчёт непрочитанного разошёлся бы с первым
   * ровно на том сообщении, из-за которого счётчик и видно.
   */
  private async buildDto(
    manager: EntityManager,
    conversation: Conversation,
    context: {
      viewerId: string;
      /** Строка состава — у чатов похода она ленивая и может отсутствовать. */
      member: ConversationMember | null;
      /** Участие человека в походах: нужно для отсчёта непрочитанного. */
      participation: TripParticipant[];
      tripTitles: Map<string, string>;
      /**
       * Подписи упоминаний для превью (02.12.2026). Кеш на ответ: список
       * диалогов не должен спрашивать одно и то же имя на каждую строку.
       */
      mentions: MentionPreview;
    },
  ): Promise<ConversationDto> {
    const lastMessage = await manager.findOne(Message, {
      where: { conversationId: conversation.id },
      // `action` нужен ленте: по нему рисуются кнопки «Подтверждаю».
      relations: { sender: true, action: true },
      order: { id: 'DESC' },
    });

    /**
     * Отсчёт непрочитанного для чата, который ни разу не открывали.
     *
     * `last_read_at` пуст, а строки состава у чатов похода ленивые:
     * «всё непрочитано» показало бы всю историю похода — на старом
     * походе это сотни сообщений и бейдж «312». Считаем с момента,
     * когда человек попал в состав: до него он этих сообщений не видел.
     */
    const since =
      context.member?.lastReadAt ??
      context.participation.find((row) => row.tripId === conversation.tripId)
        ?.createdAt ??
      null;

    /**
     * Та же граница уходит клиенту `myLastReadAt` (25.11.2026).
     *
     * Экран диалога показывает разделитель «Новые сообщения» и
     * прокручивается к первому непрочитанному, а отметку прочтения ставит
     * сразу при открытии — после неё первое непрочитанное уже не вычислить.
     * Поэтому граница приходит вместе с `unreadCount`, и экран запоминает
     * её до `POST /read`. Второго расчёта нет намеренно: разделитель обязан
     * совпасть со счётчиком на том же сообщении.
     */
    const unreadCount = await this.countUnread(
      manager,
      conversation.id,
      context.viewerId,
      since,
    );

    const peer =
      conversation.kind === 'direct'
        ? await this.peerOf(manager, conversation, context.viewerId)
        : null;

    const peerLastReadAt =
      conversation.kind === 'direct'
        ? await this.peerReadAt(manager, conversation, peer?.id ?? null)
        : null;

    /**
     * Метка «читал кто-то, кроме меня» (02.12.2026).
     *
     * У личного диалога читатель один — это `peerLastReadAt`; у группового
     * берём максимум по остальным участникам. По ней клиент решает, можно ли
     * ещё править своё сообщение, поэтому второго расчёта нет: та же метка
     * проверяется в `ownMessage` на сервере.
     */
    const othersLastReadAt =
      conversation.kind === 'direct'
        ? peerLastReadAt
        : await this.lastReadByOthers(manager, conversation.id, context.viewerId);

    /**
     * Токены в последнем сообщении — именами для строки ленты (02.12.2026).
     *
     * `lastMessage.body` не подменяем: это настоящая реплика, и кадр
     * `message` приносит её в открытую переписку, где `ConversationThread`
     * сам рисует по токену имя и ссылку. Иначе только что пришедшее
     * сообщение потеряло бы ссылку на объект и человека. Превью — отдельным
     * полем `lastMessagePreview`.
     */
    if (lastMessage !== null) {
      await context.mentions.resolve(manager, [lastMessage.body]);
    }

    const dto = ConversationDto.from(conversation, {
      peer,
      lastMessage,
      unreadCount,
      viewerId: context.viewerId,
      tripTitle: conversation.tripId
        ? (context.tripTitles.get(conversation.tripId) ?? null)
        : null,
      muted: Boolean(context.member?.mutedAt),
      hidden: Boolean(context.member?.hiddenAt),
      peerLastReadAt,
      othersLastReadAt,
      myLastReadAt: since,
      lastMessagePreview:
        lastMessage !== null
          ? context.mentions.render(lastMessage.body)
          : null,
    });

    /**
     * Действие диалога, а не только последнего сообщения (24.11.2026).
     *
     * Раньше кнопка «Подтверждаю» жила на последнем сообщении диалога, и
     * любая реплика после уведомления о переводе её гасила. С полем обратной
     * связи («деньги ещё не пришли, жду») это перестало быть редким случаем —
     * человек пишет отправителю и тут же теряет возможность подтвердить.
     *
     * **Какое действие показывать, решает сервер, а не порядок сообщений.**
     * Неразрешённый перевод (`pending`, адресован смотрящему) важнее просьбы
     * организатора о платеже: пока перевод ждёт ответа, лента обязана держать
     * «Подтверждаю», даже если просьба пришла позже. Просьба выходит вперёд,
     * только когда перевода в диалоге нет или он уже подтверждён. Двух
     * действий лента не показывает — поле одно.
     *
     * **Почему `disputed` не попадает.** Кнопки «не получено» больше нет,
     * такие строки остались только от прежних прогонов; поднимать их снова
     * в ленту значило бы вернуть снятый сценарий.
     *
     * Запрос один на диалог, как и раньше: из него же берётся действие для
     * `lastMessage.action` — совместимость со старыми проверками сохраняется.
     */
    const pending = await manager.find(Message, {
      where: {
        conversationId: conversation.id,
        action: { targetUserId: context.viewerId, state: 'pending' },
      },
      relations: { action: true },
      order: { id: 'DESC' },
    });

    const dialogAction =
      pending.find((row) => row.action?.kind === 'money_received') ??
      /**
       * «Завёл аккаунт» (30.11.2026): запрос ждёт ответа адресата, и карточка
       * с «ОК» / «Не знаю такого» должна быть видна в личке. Стоит после
       * денег (подтверждение перевода важнее) и до просьбы о платеже.
       */
      pending.find((row) => row.action?.kind === 'virtual_claim') ??
      pending.find((row) => row.action?.kind === 'payment_request') ??
      null;

    if (dialogAction?.action) {
      dto.action = MessageActionDto.from(
        dialogAction.action,
        context.viewerId,
        dialogAction.senderId,
      );
    }

    if (
      dto.lastMessage !== null &&
      dto.lastMessage.action === null &&
      pending[0]?.action
    ) {
      dto.lastMessage.action = MessageActionDto.from(
        pending[0].action,
        context.viewerId,
        pending[0].senderId,
      );
    }

    return dto;
  }

  /**
   * Названия походов для чатов похода — одним запросом.
   *
   * Имя похода — цель (`tripNameOf` в `trip-name.ts`), та же функция, что
   * называет поход в уведомлениях: иначе одно и то же место называлось бы
   * по-разному. Анонс — подпись гостевой, а не имя.
   */
  private async tripTitlesOf(
    manager: EntityManager,
    conversations: Conversation[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        conversations
          .map((row) => row.tripId)
          .filter((id): id is string => id !== null && id !== undefined),
      ),
    ];

    if (ids.length === 0) return new Map();

    const trips = await manager.find(Trip, {
      where: { id: In(ids) },
      relations: { goalObject: true },
    });

    return new Map(
      await Promise.all(
        trips.map(async (trip) => [
          trip.id,
          await tripNameOf(manager, trip),
        ] as const),
      ),
    );
  }

  /** Когда собеседник личного диалога читал его в последний раз. */
  private async peerReadAt(
    manager: EntityManager,
    conversation: Conversation,
    peerId: string | null,
  ): Promise<Date | null> {
    if (!peerId) return null;

    const row = await manager.findOne(ConversationMember, {
      where: { conversationId: conversation.id, userId: peerId },
    });

    return row?.lastReadAt ?? null;
  }

  /**
   * Когда диалог последний раз читал кто-то, кроме этого человека
   * (02.12.2026).
   *
   * Правило фиксации: «прочитал хоть один человек — текст зафиксирован».
   * Поэтому у личного диалога это метка собеседника, у группового — самая
   * свежая метка среди остальных участников. Автор читателем не считается,
   * иначе своё сообщение фиксировалось бы в момент отправки. Участник без
   * строки состава просто не читал; системные строки `last_read_at`
   * не двигают вовсе, поэтому появившаяся ниже системная запись сообщение
   * не фиксирует.
   */
  private async lastReadByOthers(
    manager: EntityManager,
    conversationId: string,
    userId: string,
  ): Promise<Date | null> {
    const rows = await manager.find(ConversationMember, {
      where: { conversationId, userId: Not(userId) },
    });

    let latest: Date | null = null;

    for (const row of rows) {
      if (!row.lastReadAt) continue;
      if (latest === null || row.lastReadAt > latest) latest = row.lastReadAt;
    }

    return latest;
  }

  /** Сколько новых сообщений в диалоге для этого человека. */
  private async countUnread(
    manager: EntityManager,
    conversationId: string,
    userId: string,
    lastReadAt: Date | null,
  ): Promise<number> {
    const qb = manager
      .createQueryBuilder(Message, 'message')
      .where('message.conversationId = :conversationId', { conversationId })
      // Свои сообщения читать не нужно, системные — тоже.
      .andWhere('message.senderId IS NOT NULL')
      .andWhere('message.senderId <> :userId', { userId });

    if (lastReadAt) {
      qb.andWhere('message.createdAt > :lastReadAt', { lastReadAt });
    }

    return qb.getCount();
  }

  /** Собеседник личного диалога — второй из пары. */
  private async peerOf(
    manager: EntityManager,
    conversation: Conversation,
    userId: string,
  ): Promise<ConversationPeerDto | null> {
    const otherId =
      conversation.directA === userId
        ? conversation.directB
        : conversation.directA;

    if (!otherId) return null;

    const user = await manager.findOne(User, { where: { id: otherId } });

    if (!user) return null;

    return {
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }

  /**
   * Кому доступен диалог — по этому списку и рассылается событие.
   *
   * Те же правила, что у `accessible()`: личный диалог — пара участников,
   * чат похода — состав похода без отказавшихся. Отказник из чата не
   * получает ни сообщений, ни метки прочтения: он «не участник», и
   * событие о жизни чата ему не нужно.
   */
  private async participantsOf(
    manager: EntityManager,
    conversation: Conversation,
  ): Promise<string[]> {
    if (conversation.kind === 'direct') {
      return [conversation.directA, conversation.directB].filter(
        (id): id is string => Boolean(id),
      );
    }

    if (!conversation.tripId) return [];

    const rows = await manager.find(TripParticipant, {
      where: { tripId: conversation.tripId, status: Not('declined') },
    });

    return rows.map((row) => row.userId);
  }

  /**
   * Аудитория кадра о сообщении (27.11.2026).
   *
   * Гостевой чат **публичного** похода читает и пишет любой авторизованный,
   * а не только состав: Анна не участник 1674, но переписывается в гостевом
   * чате. Событие «составу» до неё не доходило, и сообщение Сергея
   * появлялось только после F5 (замечание заказчика 27.11.2026).
   *
   * Поэтому для такого чата возвращается `tripId` — сигнал рассылается всем
   * подключённым (`emitPublicMessage*`), а не адресно. У закрытого похода
   * и у членского чата правила прежние: состав диалога.
   */
  private async messageAudience(
    manager: EntityManager,
    conversation: Conversation,
  ): Promise<{ tripId: string | null; recipientIds: string[] }> {
    if (conversation.kind !== 'trip_guest' || !conversation.tripId) {
      return {
        tripId: null,
        recipientIds: await this.participantsOf(manager, conversation),
      };
    }

    const trip = await manager.findOne(Trip, {
      where: { id: conversation.tripId },
      select: { id: true, visibility: true },
    });

    if (trip?.visibility === 'public') {
      return { tripId: String(conversation.tripId), recipientIds: [] };
    }

    return {
      tripId: null,
      recipientIds: await this.participantsOf(manager, conversation),
    };
  }

  /** Проверить, что диалог этому человеку доступен. */
  private async accessible(
    manager: EntityManager,
    userId: string,
    conversationId: number,
  ): Promise<Conversation> {
    const conversation = await manager.findOne(Conversation, {
      where: { id: String(conversationId) },
    });

    if (!conversation) {
      throw new NotFoundException('Диалог не найден');
    }

    if (conversation.kind === 'direct') {
      const member = await manager.findOne(ConversationMember, {
        where: { conversationId: conversation.id, userId },
      });

      if (!member) {
        throw new ForbiddenException('Это не твой диалог');
      }

      return conversation;
    }

    const participant = conversation.tripId
      ? await manager.findOne(TripParticipant, {
          where: { tripId: conversation.tripId, userId },
        })
      : null;

    if (!participant || participant.status === 'declined') {
      throw new ForbiddenException('Этот чат тебе недоступен');
    }

    return conversation;
  }
}

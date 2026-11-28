import { InternalServerErrorException } from '@nestjs/common';
import { In, type EntityManager } from 'typeorm';

import { Conversation } from './entities/conversation.entity';
import { Message } from './entities/message.entity';
import { User } from '../users/entities/user.entity';
import { agree, roleForms, type TextGender } from './notification-text';
import type {
  ChatKind,
  SystemChatData,
  SystemChatSegment,
  SystemChatUser,
} from './trip.types';

/**
 * Системные сообщения чатов похода — одной фабрикой (28.11.2026).
 *
 * Заказчик с живой проверки 1674 просил, чтобы история состава читалась
 * человеческим языком: «Борис подал заявку на участие», «Анна принята
 * в состав группы», «Сергей пригласил Владимир, Юлия». Отсюда три правила,
 * которые держатся в одном месте:
 *
 * - **текст согласуется с полом** — `agree` из `notification-text.ts`;
 * - **имена кликабельны** — в `segments` каждый человек идёт с `userId`,
 *   а не растворяется в строке;
 * - **приглашения живут одной записью на приглашающего**: новое имя
 *   дописывается, ответившее — вычёркивается (`syncInviteMessage`,
 *   `removeInviteeFromInviteMessages`).
 *
 * `body` остаётся обычным текстом: его читают уведомления и клиенты,
 * которые структуру ещё не знают.
 */

/** Что вернулось после записи: по нему после COMMIT уходит сигнал. */
export interface SystemNotice {
  chatId: string;
  messageId: string;
  kind: ChatKind;
  body: string;
  action: 'created' | 'updated' | 'deleted';
}

/** Готовое системное сообщение: текст для людей и структура для чата. */
export interface SystemChatMessage {
  body: string;
  data: SystemChatData;
}

/** Часть текста: строка как есть или человек, чьё имя станет ссылкой. */
type Part = string | User;

function systemUserOf(user: User): SystemChatUser {
  return {
    id: user.id,
    name: user.displayName,
    avatarUrl: user.avatarUrl ?? null,
    gender: user.gender ?? null,
    isVirtual: user.isVirtual === true,
  };
}

function genderOf(user: User): TextGender {
  return user.gender ?? null;
}

/**
 * Собрать текст из кусков.
 *
 * Люди попадают в `users` один раз, а в `segments` — каждым упоминанием:
 * в «Сергей пригласил Сергей» две ссылки на одного человека допустимы,
 * а снимок профиля нужен один.
 */
function compose(parts: Part[]): Pick<SystemChatData, 'users' | 'segments'> {
  const users = new Map<string, SystemChatUser>();
  const segments: SystemChatSegment[] = [];

  for (const part of parts) {
    if (typeof part === 'string') {
      if (part.length > 0) segments.push({ text: part });
      continue;
    }

    users.set(part.id, systemUserOf(part));
    segments.push({ text: part.displayName, userId: part.id });
  }

  return { users: [...users.values()], segments };
}

function messageOf(
  kind: string,
  parts: Part[],
  extra: Partial<SystemChatData> = {},
): SystemChatMessage {
  const composed = compose(parts);

  return {
    body: composed.segments.map((segment) => segment.text).join(''),
    data: { kind, ...composed, ...extra },
  };
}

// ─────────────────────────────── тексты событий ───────────────────────────────

/** «Борис подал заявку на участие». */
export function applicationCreated(applicant: User): SystemChatMessage {
  return messageOf('application_created', [
    applicant,
    ` ${agree(genderOf(applicant), 'подал', 'подала')} заявку на участие`,
  ]);
}

/** «Анна отозвала заявку на участие». */
export function applicationWithdrawn(applicant: User): SystemChatMessage {
  return messageOf('application_withdrawn', [
    applicant,
    ` ${agree(genderOf(applicant), 'отозвал', 'отозвала')} заявку на участие`,
  ]);
}

/** «Анна не принята в состав группы» — организатор отклонил заявку. */
export function applicationRejected(applicant: User): SystemChatMessage {
  return messageOf('application_rejected', [
    applicant,
    ` ${agree(genderOf(applicant), 'не принят', 'не принята')} в состав группы`,
  ]);
}

/** «Анна принята в состав группы». */
export function participantAccepted(participant: User): SystemChatMessage {
  return messageOf('participant_accepted', [
    participant,
    ` ${agree(genderOf(participant), 'принят', 'принята')} в состав группы`,
  ]);
}

/** «Анна не смогла принять участие» — приглашённая отказалась. */
export function invitationDeclined(invitee: User): SystemChatMessage {
  return messageOf('invitation_declined', [
    invitee,
    ` ${agree(genderOf(invitee), 'не смог', 'не смогла')} принять участие`,
  ]);
}

/**
 * Смена собственного статуса участия.
 *
 * «Анна идёт», «Анна: проблемы с участием», «Анна не идёт»,
 * «Анна покинула группу». Последнее — только переход из `going`: человек
 * был в группе и вышел, а не просто передумал на стадии «пока не решил».
 */
export function statusChanged(
  participant: User,
  status: string,
  previousStatus: string | null,
): SystemChatMessage {
  switch (status) {
    case 'going':
      return messageOf('participant_going', [participant, ' идёт']);
    case 'maybe':
      return messageOf('participant_maybe', [
        participant,
        ': проблемы с участием',
      ]);
    case 'helping':
      return messageOf('participant_helping', [
        participant,
        ': помогает, но не идёт',
      ]);
    case 'declined':
      return previousStatus === 'going'
        ? messageOf('participant_left', [
            participant,
            ` ${agree(genderOf(participant), 'покинул', 'покинула')} группу`,
          ])
        : messageOf('participant_declined', [participant, ' не идёт']);
    case 'invited':
      return messageOf('participant_invited', [
        participant,
        ` ${agree(genderOf(participant), 'приглашён', 'приглашена')}`,
      ]);
    default:
      return messageOf('participant_status', [participant, `: ${status}`]);
  }
}

/**
 * Тематический чат, в котором отзывается назначение роли (28.11.2026).
 *
 * Заказчик: «Есть две тематичные закладки Питание и Аптечка, в них нужно
 * транслировать соответствующие системные сообщения о назначении завхоза
 * или медика». Пара названа **явно**, а не выведена из матрицы
 * `role_tab_permissions`: по матрице завхоз ведёт ещё и «Снаряжение»
 * (`seed-role-tabs.mjs`), но заказчик просил две закладки, и строку
 * «Анна назначена завхозом» в чате снаряжения он не увидит.
 *
 * Роль — не право: если матрицу однажды перепишут, тематический чат события
 * роли не переедет. Это осознанно: строка говорит «кто ведёт питание»,
 * а не «кому открыта вкладка».
 */
const ROLE_CHAT_KINDS: Record<string, ChatKind> = {
  quartermaster: 'trip_meals',
  doctor: 'trip_first_aid',
};

/** Чаты, где, кроме «Участников», видно это событие роли. */
export function roleChatKinds(role: { code: string }): ChatKind[] {
  const kind = ROLE_CHAT_KINDS[role.code];

  return kind ? [kind] : [];
}

/** «Анна назначена медиком». */
export function roleAssigned(
  participant: User,
  role: { code: string; name: string },
): SystemChatMessage {
  return messageOf('role_assigned', [
    participant,
    ` ${agree(genderOf(participant), 'назначен', 'назначена')} `,
    roleForms(role).instrumental,
  ]);
}

/** «Анна освобождена от роли медика». */
export function roleRemoved(
  participant: User,
  role: { code: string; name: string },
): SystemChatMessage {
  return messageOf('role_removed', [
    participant,
    ` ${agree(genderOf(participant), 'освобождён', 'освобождена')} от роли `,
    roleForms(role).genitive,
  ]);
}

/** «Анна на маршруте». */
export function participantOnRoute(participant: User): SystemChatMessage {
  return messageOf('participant_on_route', [participant, ' на маршруте']);
}

/** «Анна вернулась с маршрута». */
export function participantReturned(participant: User): SystemChatMessage {
  return messageOf('participant_returned', [
    participant,
    ` ${agree(genderOf(participant), 'вернулся', 'вернулась')} с маршрута`,
  ]);
}

/** «Анна исключена из состава». */
export function participantExcluded(participant: User): SystemChatMessage {
  return messageOf('participant_excluded', [
    participant,
    ` ${agree(genderOf(participant), 'исключён', 'исключена')} из состава`,
  ]);
}

/** «Сергей добавил участника Виктор». */
export function virtualParticipantAdded(actor: User, virtual: User): SystemChatMessage {
  return messageOf('virtual_added', [
    actor,
    ` ${agree(genderOf(actor), 'добавил', 'добавила')} участника `,
    virtual,
  ]);
}

/** «Сергей исключил участника Виктор». */
export function virtualParticipantRemoved(
  actor: User,
  virtual: User,
): SystemChatMessage {
  return messageOf('virtual_removed', [
    actor,
    ` ${agree(genderOf(actor), 'исключил', 'исключила')} участника `,
    virtual,
  ]);
}

/**
 * «Сергей пригласил Владимир, Юлия, Степан».
 *
 * Имена — в именительном падеже, как их пишет заказчик: склонять чужие имена
 * алгоритмом нельзя, а «пригласил Владимира» на незнакомом имени врёт.
 */
export function invitationMessage(actor: User, invitees: User[]): SystemChatMessage {
  const parts: Part[] = [
    actor,
    ` ${agree(genderOf(actor), 'пригласил', 'пригласила')} `,
  ];

  invitees.forEach((invitee, index) => {
    if (index > 0) parts.push(', ');
    parts.push(invitee);
  });

  return messageOf('invite', parts, {
    actorId: actor.id,
    invitees: invitees.map((invitee) => invitee.id),
  });
}

/** «Сергей отозвал приглашение для Юлия». */
export function invitationRevoked(actor: User, invitee: User): SystemChatMessage {
  return messageOf('invite_revoked', [
    actor,
    ` ${agree(genderOf(actor), 'отозвал', 'отозвала')} приглашение для `,
    invitee,
  ]);
}

// ─────────────────────────────── запись и правка ───────────────────────────────

async function chatOf(
  manager: EntityManager,
  tripId: string,
  kind: ChatKind,
): Promise<Conversation> {
  const chat = await manager.findOne(Conversation, {
    where: { tripId, kind },
  });

  if (!chat) {
    throw new InternalServerErrorException(
      `У похода нет чата «${kind}» — данные похода повреждены`,
    );
  }

  return chat;
}

/**
 * Записать системное сообщение и вернуть сигнал для отправки после COMMIT.
 *
 * Внутри транзакции: строка не должна появиться, если действие откатится.
 * Сигнал шлётся вызывающим после COMMIT, чтобы чат прочитал сохранённое.
 */
export async function postSystemChatMessage(
  manager: EntityManager,
  tripId: string,
  kind: ChatKind,
  message: SystemChatMessage,
): Promise<SystemNotice> {
  const chat = await chatOf(manager, tripId, kind);

  const saved = await manager.save(
    manager.create(Message, {
      conversationId: chat.id,
      senderId: null,
      body: message.body,
      systemKind: message.data.kind,
      systemData: message.data,
    }),
  );

  return {
    chatId: chat.id,
    messageId: saved.id,
    kind,
    body: message.body,
    action: 'created',
  };
}

/**
 * Событие роли — в «Участники» и в тематический чат этой роли (28.11.2026).
 *
 * Возвращает все сигналы: после COMMIT каждый уходит в свой чат кадром
 * `message`, как обычное сообщение, и открытая вкладка «Питание» или
 * «Аптечка» показывает строку без F5. Карточки уведомления у тематических
 * чатов нет (`emitSystemNotices` заводит её только для «Участников»):
 * назначение уже пришло карточкой «роль назначена».
 */
export async function postRoleSystemMessage(
  manager: EntityManager,
  tripId: string,
  role: { code: string; name: string },
  message: SystemChatMessage,
): Promise<SystemNotice[]> {
  const notices = [
    await postSystemChatMessage(manager, tripId, 'trip_members', message),
  ];

  for (const kind of roleChatKinds(role)) {
    notices.push(await postSystemChatMessage(manager, tripId, kind, message));
  }

  return notices;
}

/**
 * Дописать приглашённого в запись приглашающего (28.11.2026).
 *
 * Одна запись на приглашающего: заказчик просил «Сергей пригласил
 * Владимир, Юлия» вместо строки на каждого. Запись ищется по `system_kind`
 * и `actorId`; если её нет — заводится.
 */
export async function syncInviteMessage(
  manager: EntityManager,
  tripId: string,
  actor: User,
  invitee: User,
): Promise<SystemNotice> {
  const chat = await chatOf(manager, tripId, 'trip_members');

  const existing = await manager
    .createQueryBuilder(Message, 'message')
    .where('message.conversation_id = :chatId', { chatId: chat.id })
    .andWhere('message.system_kind = :kind', { kind: 'invite' })
    .andWhere("message.system_data->>'actorId' = :actorId", {
      actorId: actor.id,
    })
    .orderBy('message.id', 'DESC')
    .getOne();

  const currentIds = (existing?.systemData?.invitees ?? []).filter(
    (id): id is string => typeof id === 'string',
  );
  const ids = currentIds.includes(invitee.id)
    ? currentIds
    : [...currentIds, invitee.id];

  const invitees = await manager.find(User, { where: { id: In(ids) } });
  const ordered = ids
    .map((id) => invitees.find((user) => user.id === id))
    .filter((user): user is User => user !== undefined);

  const next = invitationMessage(actor, ordered);

  if (!existing) {
    return postSystemChatMessage(manager, tripId, 'trip_members', next);
  }

  await manager.update(Message, existing.id, {
    body: next.body,
    systemKind: next.data.kind,
    systemData: next.data,
  });

  return {
    chatId: chat.id,
    messageId: existing.id,
    kind: 'trip_members',
    body: next.body,
    action: 'updated',
  };
}

/**
 * Убрать человека из всех записей приглашений (28.11.2026).
 *
 * Ответил ли приглашённый «идёт», отказался или приглашение отозвали —
 * ожидание закончилось, и его имя из списка уходит. Запись без имён
 * удаляется: «Сергей пригласил» без продолжения — не сообщение.
 */
export async function removeInviteeFromInviteMessages(
  manager: EntityManager,
  tripId: string,
  inviteeId: string,
): Promise<SystemNotice[]> {
  const chat = await chatOf(manager, tripId, 'trip_members');

  const messages = await manager
    .createQueryBuilder(Message, 'message')
    .where('message.conversation_id = :chatId', { chatId: chat.id })
    .andWhere('message.system_kind = :kind', { kind: 'invite' })
    .orderBy('message.id', 'ASC')
    .getMany();

  const notices: SystemNotice[] = [];

  for (const message of messages) {
    const data = message.systemData;
    const currentIds = (data?.invitees ?? []).filter(
      (id): id is string => typeof id === 'string',
    );
    if (!currentIds.includes(inviteeId)) continue;

    const ids = currentIds.filter((id) => id !== inviteeId);

    if (ids.length === 0) {
      await manager.delete(Message, message.id);
      notices.push({
        chatId: chat.id,
        messageId: message.id,
        kind: 'trip_members',
        body: message.body,
        action: 'deleted',
      });
      continue;
    }

    const actor = data?.actorId
      ? await manager.findOne(User, { where: { id: data.actorId } })
      : null;
    if (!actor) continue;

    const users = await manager.find(User, { where: { id: In(ids) } });
    const ordered = ids
      .map((id) => users.find((user) => user.id === id))
      .filter((user): user is User => user !== undefined);
    const next = invitationMessage(actor, ordered);

    await manager.update(Message, message.id, {
      body: next.body,
      systemKind: next.data.kind,
      systemData: next.data,
    });

    notices.push({
      chatId: chat.id,
      messageId: message.id,
      kind: 'trip_members',
      body: next.body,
      action: 'updated',
    });
  }

  return notices;
}

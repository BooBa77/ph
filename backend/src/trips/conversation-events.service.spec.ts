import { describe, expect, it } from 'vitest';

import { ConversationEventsService } from './conversation-events.service';
import type { ConversationEvent } from './conversation-events.service';

/**
 * Канал событий переписки (24.11.2026).
 *
 * Юнит проверяет то, чего не видно в живой проверке: событие одного
 * человека не уходит другому, чаты похода и личные едут одним потоком,
 * payload не несёт DTO (только `conversationId`, `kind`, `actorId`, `at`),
 * и канал закрывается на последнем подписчике. Последнее — через
 * поведение, а не через приватное поле: после отписки нового подписчика
 * не должно догонять старое событие.
 */
describe('ConversationEventsService', () => {
  it('отдаёт событие «сообщение» подписчику человека', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));

    service.emitMessage(['user-1'], '1268', 'user-2');

    expect(received).toEqual([
      {
        conversationId: '1268',
        kind: 'message',
        actorId: 'user-2',
        at: expect.any(String),
      },
    ]);

    subscription.unsubscribe();
  });

  it('не путает людей', () => {
    const service = new ConversationEventsService();
    const first: ConversationEvent[] = [];
    const second: ConversationEvent[] = [];

    const a = service.stream('user-1').subscribe((event) => first.push(event));
    const b = service.stream('user-2').subscribe((event) => second.push(event));

    service.emitMessage(['user-1'], '1268', 'user-2');

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);

    a.unsubscribe();
    b.unsubscribe();
  });

  it('раздаёт одно сообщение нескольким участникам диалога', () => {
    const service = new ConversationEventsService();
    const first: ConversationEvent[] = [];
    const second: ConversationEvent[] = [];
    const third: ConversationEvent[] = [];

    const a = service.stream('user-1').subscribe((event) => first.push(event));
    const b = service.stream('user-2').subscribe((event) => second.push(event));
    const c = service.stream('user-3').subscribe((event) => third.push(event));

    service.emitMessage(['user-1', 'user-2'], '193', 'user-1');

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    // Третий человек в состав не входит — ему события не положено.
    expect(third).toHaveLength(0);

    a.unsubscribe();
    b.unsubscribe();
    c.unsubscribe();
  });

  it('повтор в списке получателей не даёт двух кадров', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));

    // Человек мог попасть и в состав диалога, и в состав похода в чате
    // похода: один диалог — одна строка на человека.
    service.emitMessage(['user-1', 'user-1'], '1268', 'user-2');

    expect(received).toHaveLength(1);

    subscription.unsubscribe();
  });

  /**
   * Гостевой чат публичного похода (27.11.2026).
   *
   * Анна не участник 1674, но читает и пишет в гостевом чате. Событие
   * «составу» до неё не доходило, и сообщение Сергея появлялось только
   * после F5. Теперь кадр этого чата уходит всем подключённым, а `tripId`
   * в нём говорит клиенту, что строки диалога в ленте может не быть.
   */
  it('гостевой чат публичного похода шлёт кадр всем с tripId', () => {
    const service = new ConversationEventsService();
    const first: ConversationEvent[] = [];
    const second: ConversationEvent[] = [];

    const a = service.stream('user-1').subscribe((event) => first.push(event));
    const b = service.stream('user-2').subscribe((event) => second.push(event));

    service.emitPublicMessage('12592', '1674', 'user-3');

    expect(first).toEqual([
      {
        conversationId: '12592',
        kind: 'message',
        tripId: '1674',
        actorId: 'user-3',
        at: expect.any(String),
      },
    ]);
    expect(second).toHaveLength(1);

    a.unsubscribe();
    b.unsubscribe();
  });

  it('различает «сообщение» и «прочитано»', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));

    service.emitRead(['user-1'], '1268', 'user-2');

    expect(received).toEqual([
      {
        conversationId: '1268',
        kind: 'read',
        actorId: 'user-2',
        at: expect.any(String),
      },
    ]);

    subscription.unsubscribe();
  });

  /**
   * Переписанный текст (24.11.2026): автосогласие через 72 часа меняет
   * `messages.body`, и открытый диалог должен заменить тело уже показанного
   * сообщения. Поэтому в кадре есть `messageId` и `body`, а `actorId` пуст:
   * человека-актора нет, и событие применяют все — включая того, кто сам
   * открыл «Бухгалтерию» и запустил расчёт.
   */
  it('отдаёт «сообщение изменилось» с id и новым текстом', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));

    service.emitMessageUpdated(['user-1'], '1268', {
      id: '346',
      body: 'Борис перевёл тебе 1000 ₽. Так как время ожидания подтверждения вышло…',
    });

    expect(received).toEqual([
      {
        conversationId: '1268',
        kind: 'message_updated',
        actorId: '',
        at: expect.any(String),
        messageId: '346',
        body: 'Борис перевёл тебе 1000 ₽. Так как время ожидания подтверждения вышло…',
        // Текст переписала система, а не автор: пометку «изменено» ставить
        // не по чему. Поле есть всегда, чтобы клиент не угадывал по
        // отсутствию ключа.
        editedAt: null,
      },
    ]);

    subscription.unsubscribe();
  });

  it('переписанный текст доходит до обоих участников диалога', () => {
    const service = new ConversationEventsService();
    const sender: ConversationEvent[] = [];
    const recipient: ConversationEvent[] = [];
    const stranger: ConversationEvent[] = [];

    const a = service.stream('user-1').subscribe((event) => sender.push(event));
    const b = service.stream('user-2').subscribe((event) => recipient.push(event));
    const c = service.stream('user-3').subscribe((event) => stranger.push(event));

    // Событие шлётся с пустым `actorId`: «своё действие не перечитываем»
    // здесь не работает, иначе открывший «Бухгалтерию» не увидел бы текст.
    service.emitMessageUpdated(['user-1', 'user-2'], '1268', {
      id: '346',
      body: 'Новый текст',
    });

    expect(sender).toHaveLength(1);
    expect(recipient).toHaveLength(1);
    expect(stranger).toHaveLength(0);

    a.unsubscribe();
    b.unsubscribe();
    c.unsubscribe();
  });

  /**
   * Правка своего сообщения человеком (25.11.2026).
   *
   * Тот же вид `message_updated`, но `actorId` заполнен: правивший уже
   * получил текст ответом `PATCH` и второй раз его не применяет. Собеседник
   * отличает действие от системного переписывания именно по этому полю.
   *
   * Вместе с телом едет `editedAt` (25.11.2026): «изменено» — часть
   * показанной строки, и открытый диалог рисует её по кадру, не делая
   * второй запрос за временем.
   */
  it('у правки человеком заполнены actorId и editedAt', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-2')
      .subscribe((event) => received.push(event));

    const editedAt = '2026-11-25T09:30:00.000Z';

    service.emitMessageUpdated(
      ['user-1', 'user-2'],
      '1268',
      { id: '346', body: 'Поправил опечатку', editedAt },
      'user-1',
    );

    expect(received).toEqual([
      {
        conversationId: '1268',
        kind: 'message_updated',
        actorId: 'user-1',
        at: expect.any(String),
        messageId: '346',
        body: 'Поправил опечатку',
        editedAt,
      },
    ]);

    subscription.unsubscribe();
  });

  /**
   * Удаление своего сообщения (25.11.2026).
   *
   * Отдельный вид, а не `message_updated` с пустым телом: открытый диалог
   * должен убрать строку, а не показать пузырь без текста. Тела в кадре
   * нет — его больше нет в базе.
   */
  it('отдаёт «сообщение удалено» с id и автором', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));

    service.emitMessageDeleted(['user-1'], '1268', '346', 'user-2');

    expect(received).toEqual([
      {
        conversationId: '1268',
        kind: 'message_deleted',
        actorId: 'user-2',
        at: expect.any(String),
        messageId: '346',
      },
    ]);

    subscription.unsubscribe();
  });

  /**
   * Прочтение гостевого чата публичного похода (02.12.2026).
   *
   * Состав диалога не равен читателям: гость пишет и читает без строки
   * состава, а фиксация сообщения касается и его. Поэтому кадр летит всем
   * подписчикам и несёт `tripId` — как сообщение в этом чате.
   */
  it('рассылает «прочитано» гостевого чата всем и с tripId', () => {
    const service = new ConversationEventsService();
    const first: ConversationEvent[] = [];
    const stranger: ConversationEvent[] = [];

    const a = service.stream('user-1').subscribe((event) => first.push(event));
    const b = service.stream('user-3').subscribe((event) => stranger.push(event));

    service.emitPublicRead('77', '1674', 'user-2');

    expect(first).toEqual([
      {
        conversationId: '77',
        kind: 'read',
        actorId: 'user-2',
        at: expect.any(String),
        tripId: '1674',
      },
    ]);
    expect(stranger).toHaveLength(1);

    a.unsubscribe();
    b.unsubscribe();
  });

  it('после отписки последнего подписчика событие никуда не идёт', () => {
    const service = new ConversationEventsService();
    const received: ConversationEvent[] = [];

    const subscription = service
      .stream('user-1')
      .subscribe((event) => received.push(event));
    subscription.unsubscribe();

    // Канал удалён — `emit` не должен падать и заводить его заново.
    expect(() => service.emitMessage(['user-1'], '1268', 'user-2')).not.toThrow();
    expect(received).toHaveLength(0);
  });

  it('событие без подписчиков не падает', () => {
    const service = new ConversationEventsService();

    expect(() => service.emitRead(['nobody'], '999', 'user-1')).not.toThrow();
  });
});

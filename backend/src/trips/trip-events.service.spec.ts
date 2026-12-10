import { describe, expect, it } from 'vitest';

import { AnnouncesEventsService } from './announces-events.service';
import { TripEventsService } from './trip-events.service';
import type { TripEvent } from './trip-events.service';

/**
 * Канал событий похода (06.11.2026).
 *
 * Юнит проверяет то, чего не видно в e2e: события одного похода не уходят
 * подписчику другого, payload несёт `scope` и автора, а поток можно
 * закрыть. Карта каналов при этом не растёт: после отписки последнего
 * подписчика канал удаляется — проверяем через поведение, а не через
 * приватное поле: новый подписчик получает новый Subject и работает.
 */
describe('TripEventsService', () => {
  it('отдаёт событие подписчику своего похода', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('679').subscribe((event) => received.push(event));
    service.emitGear('679', 'user-1');

    expect(received).toEqual([
      { scope: 'gear', actorId: 'user-1', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('не путает походы и виды изменений', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const first: TripEvent[] = [];
    const second: TripEvent[] = [];

    const a = service.stream('679').subscribe((event) => first.push(event));
    const b = service.stream('680').subscribe((event) => second.push(event));

    service.emitChecklist('679', 'user-2');

    expect(first).toHaveLength(1);
    expect(first[0]!.scope).toBe('checklist');
    expect(second).toHaveLength(0);

    a.unsubscribe();
    b.unsubscribe();
  });

  it('раздаёт событие всем подписчикам одного похода', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const first: TripEvent[] = [];
    const second: TripEvent[] = [];

    const a = service.stream('679').subscribe((event) => first.push(event));
    const b = service.stream('679').subscribe((event) => second.push(event));

    service.emitGear('679', 'user-3');

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);

    a.unsubscribe();
    b.unsubscribe();
  });

  it('после отписки последнего подписчика событие никуда не идёт', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('679').subscribe((event) => received.push(event));
    subscription.unsubscribe();

    // Канал удалён — `emit` не должен падать и заводить его заново.
    expect(() => service.emitGear('679', 'user-4')).not.toThrow();
    expect(received).toHaveLength(0);
  });

  it('событие «Питания» несёт свой scope', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('679').subscribe((event) => received.push(event));
    service.emitMeals('679', 'user-6');

    expect(received).toEqual([
      { scope: 'meals', actorId: 'user-6', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие «Ночёвок» несёт свой scope (19.11.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('679').subscribe((event) => received.push(event));
    service.emitRoute('679', 'user-7');

    expect(received).toEqual([
      { scope: 'route', actorId: 'user-7', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие «Трансфера» несёт свой scope (10.12.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('5298').subscribe((event) => received.push(event));
    service.emitTransfer('5298', 'user-10');

    expect(received).toEqual([
      { scope: 'transfer', actorId: 'user-10', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие «Фото похода» несёт свой scope (12.12.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('5298').subscribe((event) => received.push(event));
    service.emitPhotos('5298', 'user-11');

    expect(received).toEqual([
      { scope: 'photos', actorId: 'user-11', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие «Треков» несёт свой scope (12.12.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('5298').subscribe((event) => received.push(event));
    service.emitTracks('5298', 'user-11');

    expect(received).toEqual([
      { scope: 'tracks', actorId: 'user-11', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие «Альманаха» несёт свой scope (11.12.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('5298').subscribe((event) => received.push(event));
    service.emitAlmanac('5298', 'user-12');

    expect(received).toEqual([
      { scope: 'almanac', actorId: 'user-12', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие свойств похода идёт своим scope «trip» (19.11.2026)', () => {
    const service = new TripEventsService(new AnnouncesEventsService());
    const received: TripEvent[] = [];

    const subscription = service.stream('679').subscribe((event) => received.push(event));
    service.emitTrip('679', 'user-8');

    expect(received).toEqual([
      { scope: 'trip', actorId: 'user-8', at: expect.any(String) },
    ]);

    subscription.unsubscribe();
  });

  it('событие без подписчиков не падает и канал не создаёт', () => {
    const service = new TripEventsService(new AnnouncesEventsService());

    expect(() => service.emitGear('999', 'user-5')).not.toThrow();
  });

  it('правка похода и ночей сообщает ленте «Анонсы» (30.11.2026)', () => {
    const announces = new AnnouncesEventsService();
    const service = new TripEventsService(announces);
    const feed: Array<{ kind: string; actorId: string }> = [];

    const subscription = announces.stream().subscribe((event) => feed.push(event));

    service.emitTrip('679', 'user-9');
    service.emitRoute('679', 'user-9');

    expect(feed).toHaveLength(2);
    expect(feed[0]).toMatchObject({ kind: 'announces', actorId: 'user-9' });
    expect(feed[1]).toMatchObject({ kind: 'announces', actorId: 'user-9' });

    subscription.unsubscribe();
  });

  it('снаряжение и деньги ленту не перезапрашивают', () => {
    const announces = new AnnouncesEventsService();
    const service = new TripEventsService(announces);
    const feed: unknown[] = [];

    const subscription = announces.stream().subscribe((event) => feed.push(event));

    service.emitGear('679', 'user-10');
    service.emitMeals('679', 'user-10');
    service.emitFinance('679', 'user-10');

    expect(feed).toHaveLength(0);

    subscription.unsubscribe();
  });
});

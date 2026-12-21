import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

/**
 * Что изменилось у маршрута (SSE, 21.12.2026).
 *
 * Замечание владельца после фронтенда «Маршрутов»: «совсем нет SSE, ни на
 * правку Маршрута, ни на лайки. Уверен, что и на прохождение не сработает».
 * Канал — тот же, что у похода: событие несёт только сигнал «перечитай» и
 * `actorId`, а данные каждый подписчик забирает своим запросом со своими
 * правами.
 *
 * Scope разделяет секции карточки, чтобы правка рейтинга не гоняла треки:
 * `route` — поля и описание, `rating` — голоса, `visits` — прохождения,
 * `tracks` — GPS-треки. `list` уходит только в общий канал списка: по нему
 * лента перезапрашивает страницу (создание, правка, удаление, голоса и
 * прохождения меняют порядок и счётчики).
 */
export type RouteEventScope = 'route' | 'rating' | 'visits' | 'tracks' | 'list';

export interface RouteEvent {
  scope: RouteEventScope;
  actorId: string;
  at: string;
}

/**
 * Канал событий маршрутов — память процесса, без базы и Redis.
 *
 * Как и у походов, процесс бэкенда один; появится второй инстанс — сюда
 * придёт pg_notify или Redis. `Map` чистится, когда уходит последний
 * подписчик маршрута, чтобы не копить пустые каналы за время жизни процесса.
 */
@Injectable()
export class RouteEventsService {
  private readonly streams = new Map<string, Subject<RouteEvent>>();
  private readonly list = new Subject<RouteEvent>();

  /** Поток изменений одного маршрута. Отписка последнего закрывает канал. */
  stream(routeId: string): Observable<RouteEvent> {
    return new Observable<RouteEvent>((subscriber) => {
      const subject = this.channel(routeId);
      const subscription = subject.subscribe(subscriber);

      return () => {
        subscription.unsubscribe();
        if (!subject.observed) this.streams.delete(routeId);
      };
    });
  }

  /** Общий поток для списка маршрутов: без ключа, только сигнал. */
  streamAll(): Observable<RouteEvent> {
    return this.list.asObservable();
  }

  /** Одно событие маршрута: в его канал и в общий канал списка. */
  emit(routeId: string, scope: Exclude<RouteEventScope, 'list'>, actorId: string): void {
    const event: RouteEvent = {
      scope,
      actorId,
      at: new Date().toISOString(),
    };

    this.streams.get(routeId)?.next(event);
    this.list.next({ ...event, scope: 'list' });
  }

  private channel(routeId: string): Subject<RouteEvent> {
    const existing = this.streams.get(routeId);
    if (existing) return existing;

    const created = new Subject<RouteEvent>();
    this.streams.set(routeId, created);
    return created;
  }
}

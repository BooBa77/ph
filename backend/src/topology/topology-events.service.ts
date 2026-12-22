import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

/**
 * Событие изменения графа «Троп» (SSE, 22.12.2026).
 *
 * Кадр — только сигнал «перечитай граф»: данные каждый подписчик забирает
 * своим `GET /api/topology` со своими фильтрами и правами. Причина одна —
 * граф всегда меняется целиком (пересборка), поэтому отдельных scope нет.
 */
export interface TopologyEvent {
  scope: 'graph';
  actorId: string;
  at: string;
}

/**
 * Канал событий топологии — память процесса, без базы и Redis.
 *
 * Как у «Маршрутов» и походов: бэкенд один, подписчиков держит один
 * `Subject`. Появится второй экземпляр — сюда придёт `pg_notify` или Redis.
 * Отдельного ключа нет: граф один на всех, поток один на приложение.
 */
@Injectable()
export class TopologyEventsService {
  private readonly stream$ = new Subject<TopologyEvent>();

  /** Общий поток изменений графа. */
  stream(): Observable<TopologyEvent> {
    return this.stream$.asObservable();
  }

  /**
   * Граф пересобран и закоммичен: сообщить всем, кто смотрит топологию.
   *
   * Вызывается только после успешного коммита внешней транзакции: иначе
   * клиент перечитал бы граф до того, как изменения стали видны.
   */
  emitGraphChanged(actorId: string): void {
    this.stream$.next({
      scope: 'graph',
      actorId,
      at: new Date().toISOString(),
    });
  }
}

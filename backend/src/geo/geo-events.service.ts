import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

import type { GeoMessageDto } from './geo.types';

/**
 * Событие гео-чата (18.12.2026).
 *
 * Пока это только новое сообщение: чат объекта обновляется в открытой
 * карточке без перезагрузки. Кадр несёт готовый DTO сообщения — он не
 * зависит от смотрящего, как сигнал уведомлений.
 */
export interface GeoEvent {
  /**
   * `message` — новое обычное сообщение чата; `chat` — чат изменился
   * (предложение фото, его выбор или отказ, системная строка), клиент
   * перечитывает список; `object` — изменились поля или фото объекта,
   * клиент перечитывает объект; `removed` — объект удалён (отклонён на
   * проверке, снят по запросу и т.п.), клиент закрывает карточку и убирает
   * объект с карты. Для `message` в кадре есть готовое сообщение, для
   * остальных — только факт изменения.
   */
  kind: 'message' | 'chat' | 'object' | 'removed';
  geoObjectId: string;
  actorId: string;
  message?: GeoMessageDto;
  at: string;
}

interface GeoViewer {
  subject: Subject<GeoEvent>;
}

/**
 * SSE-каналы гео-объектов и присутствие смотрящих (18.12.2026).
 *
 * Одно соединение на пару «объект + человек». Пока карточка объекта
 * открыта, вкладка держит поток `GET /geo/objects/:id/events`; сервер по
 * этому потоку знает, кто и какой объект видит. Присутствие нужно не для
 * красивых аватарок, а для правила уведомлений: если объект уже открыт
 * хотя бы у одного топографа, пользовательские события (<!>, позже
 * предложения фото) карточек не создают. Факт посещения нигде не
 * показывается.
 *
 * Ключ SSE-потока — `objectId:userId`: общий `streamSse` умеет открывать
 * канал только по строковому ключу, поэтому личность приезжает в ключе.
 * Живёт всё в памяти процесса — как и остальные SSE-каналы проекта
 * (бэкенд один). Отписка последнего смотрящего закрывает Subject.
 */
@Injectable()
export class GeoEventsService {
  private readonly channels = new Map<string, Map<string, GeoViewer>>();

  /**
   * Поток событий объекта для одного человека.
   *
   * Подписка регистрирует присутствие, отписка снимает его. Возвращает
   * Observable, как требует общий `streamSse`.
   */
  stream(key: string): Observable<GeoEvent> {
    const separator = key.indexOf(':');
    const objectId = separator === -1 ? key : key.slice(0, separator);
    const userId = separator === -1 ? '' : key.slice(separator + 1);

    return new Observable<GeoEvent>((subscriber) => {
      const viewer = this.viewer(objectId, userId);
      const subscription = viewer.subject.subscribe(subscriber);

      return () => {
        subscription.unsubscribe();
        if (viewer.subject.observed) return;

        const viewers = this.channels.get(objectId);
        if (viewers?.get(userId) === viewer) {
          viewers.delete(userId);
          if (viewers.size === 0) this.channels.delete(objectId);
        }
      };
    });
  }

  /** Кто сейчас держит карточку объекта открытой (по SSE-потокам). */
  viewerIds(objectId: string): string[] {
    const viewers = this.channels.get(objectId);
    return viewers ? [...viewers.keys()] : [];
  }

  /** Новое сообщение чата — всем, кто смотрит объект. */
  emitMessage(
    objectId: string,
    message: GeoMessageDto,
    actorId: string,
  ): void {
    const viewers = this.channels.get(objectId);
    if (!viewers) return;

    const at = new Date().toISOString();
    const payload: GeoEvent = {
      kind: 'message',
      geoObjectId: objectId,
      actorId,
      message,
      at,
    };

    for (const viewer of viewers.values()) viewer.subject.next(payload);
  }

  /** Чат объекта изменился вне обычного сообщения: перечитать список. */
  emitChatChanged(objectId: string, actorId: string): void {
    this.emitSignal(objectId, 'chat', actorId);
  }

  /** Поля или фото объекта изменились: перечитать карточку. */
  emitObjectChanged(objectId: string, actorId: string): void {
    this.emitSignal(objectId, 'object', actorId);
  }

  /**
   * Объект удалён: у всех, кто держит его карточку открытой, она закрывается
   * и объект уходит с карты (20.12.2026). Раньше удаление (отклонение на
   * проверке, снятие по запросу, закрытие загадки) приезжало только
   * уведомлениями, и карточка с объектом оставалась на экране, в том числе
   * у того, кто отклонил трек из уведомления.
   */
  emitObjectRemoved(objectId: string, actorId: string): void {
    this.emitSignal(objectId, 'removed', actorId);
  }

  private emitSignal(
    objectId: string,
    kind: 'chat' | 'object' | 'removed',
    actorId: string,
  ): void {
    const viewers = this.channels.get(objectId);
    if (!viewers) return;

    const at = new Date().toISOString();
    const payload: GeoEvent = {
      kind,
      geoObjectId: objectId,
      actorId,
      at,
    };
    for (const viewer of viewers.values()) viewer.subject.next(payload);
  }

  private viewer(objectId: string, userId: string): GeoViewer {
    const viewers =
      this.channels.get(objectId) ?? new Map<string, GeoViewer>();
    this.channels.set(objectId, viewers);

    const existing = viewers.get(userId);
    if (existing) return existing;

    const created: GeoViewer = { subject: new Subject<GeoEvent>() };
    viewers.set(userId, created);
    return created;
  }
}

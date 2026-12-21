import { Module } from '@nestjs/common';

import { RouteEventsService } from './route-events.service';

/**
 * Отдельный модуль канала событий «Маршрутов».
 *
 * Вынесен из `RoutesModule`, чтобы его мог импортировать `TripsModule`:
 * завершение похода снимает ручные отметки маршрута и должно сообщить
 * карточке маршрута `scope = 'visits'`. `RoutesModule` сам импортирует
 * `TripsModule` ради разбора ссылок nakarte, поэтому событие в `TripsModule`
 * через `RoutesModule` дало бы цикл. Здесь же только `Subject` в памяти —
 * зависимостей от доменов нет.
 */
@Module({
  providers: [RouteEventsService],
  exports: [RouteEventsService],
})
export class RouteEventsModule {}

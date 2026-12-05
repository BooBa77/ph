import { ApiProperty } from '@nestjs/swagger';

import type { User } from '../entities/user.entity';

/**
 * Публичный профиль человека — то, что видит **кто угодно**, а не владелец.
 *
 * Повод: страница «Контакты» (`docs/ph/trip-tabs.md`, Ф5) — поиск людей
 * и профиль найденного. Без неё приглашение в поход упирается в имя,
 * а «кто это вообще» узнать негде.
 *
 * **Чего здесь намеренно нет.** `UserResponseDto` (свой профиль) отдаёт
 * пищевые ограничения, аллергии и спортивный опыт — это личное, и человек
 * показывает его сам, когда захочет. Здесь только то, что и так видно
 * в походах и чатах: имя, аватарка, город и «на сайте с». Публичная часть
 * спортивного опыта (раздел «Достижения», 02.12.2026) живёт не здесь,
 * а в `GET /users/:id/public-sections`: у публичного профиля остаётся
 * короткий контракт «кто это», а достижения — отдельный раздел.
 *
 * Город — потому что имена повторяются, и «Иван из Иркутска» отличается
 * от «Ивана из Ангарска» без открытия профиля. `createdAt` — «на сайте
 * с марта 2026»: это дешёвый признак «человек не вчера пришёл» и ничего
 * личного не раскрывает.
 */
export class UserPublicProfileDto {
  @ApiProperty({
    description: 'Id пользователя',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
  })
  id: string;

  @ApiProperty({ description: 'Отображаемое имя', example: 'booba' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  @ApiProperty({
    description: 'Город',
    example: 'Иркутск',
    nullable: true,
  })
  location: string | null;

  @ApiProperty({
    description: 'Когда человек появился на сайте',
    example: '2026-03-01T10:00:00.000Z',
  })
  createdAt: string;

  /**
   * Это я? Нужно интерфейсу, чтобы на своей странице не предлагать
   * «написать себе» и показать «это ты». Считается по токену, а не
   * сравнением на клиенте: клиент сравнивает id, а сервер знает точно.
   */
  @ApiProperty({ description: 'Это профиль того, кто смотрит', example: false })
  isSelf: boolean;

  /**
   * Есть ли у смотрящего с этим человеком общий поход.
   *
   * По нему профиль показывает кнопку «Написать»: писать незнакомому
   * человеку из ниоткуда в проекте не за что — ни модерации, ни блокировок
   * нет, а личный диалог заводится одной кнопкой. Отвечает сервер, потому
   * что для этого нужен состав обоих, а не только id.
   *
   * `false` у своего профиля: с самим собой диалог не нужен.
   */
  @ApiProperty({
    description: 'Есть общий поход — можно написать',
    example: true,
  })
  hasSharedTrip: boolean;

  /**
   * Сколько объектов справочника человек создал (06.12.2026).
   *
   * Заказчик: в чужом профиле пункт «Объекты» виден, только если человек
   * что-то создал, иначе он ведёт в пустой раздел. Считается прямо в
   * запросе профиля, а не отдельной ручкой: меню решает видимость пункта
   * по ответу `GET /users/:id`, второго запроса ради цифры не нужно.
   * Объекты, импортированные с nature.baikal.ru, не считаются: у них
   * `author_user_id` пуст.
   */
  @ApiProperty({ description: 'Сколько объектов создал человек', example: 3 })
  objectsCount: number;

  static from(
    user: User,
    isSelf: boolean,
    hasSharedTrip = false,
    objectsCount = 0,
  ): UserPublicProfileDto {
    return {
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      location: user.location,
      createdAt: user.createdAt.toISOString(),
      isSelf,
      hasSharedTrip,
      objectsCount,
    };
  }
}

import { ApiProperty } from '@nestjs/swagger';

/**
 * Походы и люди вокруг объекта справочника (03.12.2026).
 *
 * Заказчик: под карточкой объекта — два списка. Первый отвечает на вопрос
 * «кто и когда туда ходил», второй — «кто там был». Это **не** карточки
 * ленты: ни анонса, ни цен, ни маршрута целиком. Наружу уходит только то,
 * что нужно строке списка: участники, короткий маршрут и даты похода, имя
 * и аватарка человека, дата его последнего похода сюда.
 *
 * **Цель похода в строке не главная** (замечание заказчика 03.12.2026):
 * под объектом цели почти всегда совпадают с его именем, поэтому поход
 * представляют участники. `title` оставлен только запасным именем строки —
 * если в завершённом походе почему-то не оказалось идущих.
 *
 * **Список походов — только состоявшиеся.** Завершённый и неотменённый
 * поход: планы и отмены под объектом не показываются, иначе подпись
 * «Завершён» понадобилась бы снова. «Бывалые туристы» считаются по тому же
 * правилу.
 *
 * `total` — сколько нашлось всего, а не сколько пришло: сервер отдаёт
 * ограниченную выборку (`RELATIONS_LIMIT` в сервисе), а интерфейс решает,
 * что писать в «Показать все (N)». Считать это на клиенте нельзя: клиент
 * видит только усечённый список.
 *
 * **Приватное не утекает.** Оба списка подчиняются правилу видимости ленты
 * (`public` ИЛИ организатор ИЛИ участник), поэтому приватный поход не
 * всплывает под объектом у постороннего — и вместе с ним не всплывают его
 * участники.
 */
export class ObjectRelationTripParticipantDto {
  @ApiProperty({
    description: 'Id человека — понадобится, если строку когда-нибудь станут ссылками',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
  })
  id: string;

  @ApiProperty({ description: 'Отображаемое имя', example: 'Анна' })
  displayName: string;
}

export class ObjectRelationTripDto {
  @ApiProperty({ description: 'Id похода', example: '1674' })
  id: string;

  @ApiProperty({
    description:
      'Имя цели похода. В строке списка не показывается: под объектом цели совпадают с его именем. Запасное имя, если участников нет',
    example: 'Витязь',
  })
  title: string;

  @ApiProperty({
    description:
      'Идущие участники похода: организатор первым, если он идёт, дальше по имени',
    type: [ObjectRelationTripParticipantDto],
  })
  participants: ObjectRelationTripParticipantDto[];

  @ApiProperty({
    description:
      'Маршрут одной строкой: markdown снят, объекты названы. null — маршрута нет',
    example: 'Классика с юга: подъём по леднику, ночёвка на Седло Мунку',
    nullable: true,
  })
  routePreview: string | null;

  @ApiProperty({
    description: 'Начало похода по решению организатора',
    example: '2026-11-28T04:10:00.000Z',
    nullable: true,
  })
  startsAt: string | null;

  @ApiProperty({
    description: 'Конец похода по решению организатора',
    example: '2026-11-29T14:11:00.000Z',
    nullable: true,
  })
  endsAt: string | null;

  @ApiProperty({
    description: 'Когда поход завершён. В этом списке всегда заполнен',
    example: '2026-11-22T07:40:39.847Z',
  })
  completedAt: string | null;
}

export class ObjectRelationPersonDto {
  @ApiProperty({
    description: 'Id человека — ссылка ведёт на /people/:id',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
  })
  id: string;

  @ApiProperty({ description: 'Отображаемое имя', example: 'Анна' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  /**
   * Откуда человек «бывалый» (04.12.2026).
   *
   * `trip` — завершённый поход сюда; `manual` — ручная отметка «я здесь был».
   * Поход главнее: если он есть, ручная строка не показывается и в SQL
   * отбрасывается, потому что поход — факт, а отметка — воспоминание.
   */
  @ApiProperty({
    description: 'Источник отметки: trip — поход, manual — ручная отметка',
    enum: ['trip', 'manual'],
    example: 'trip',
  })
  source: 'trip' | 'manual';

  @ApiProperty({
    description: 'Дата последнего завершённого похода сюда; только для source=trip',
    example: '2026-11-14T05:00:00.000Z',
    nullable: true,
  })
  lastTripAt: string | null;

  /**
   * Дата ручной отметки — частями (04.12.2026).
   *
   * `null` во всех трёх — «дату не помнит»; такие строки в списке идут
   * в конце. Год без месяца и месяц без дня — законные варианты: заказчик
   * разрешил помнить только год.
   */
  @ApiProperty({
    description: 'Год ручной отметки; null — дату не помнит или отметка из похода',
    nullable: true,
    example: 2024,
  })
  visitYear: number | null;

  @ApiProperty({
    description: 'Месяц ручной отметки; null — помнит только год',
    nullable: true,
    example: 7,
  })
  visitMonth: number | null;

  @ApiProperty({
    description: 'День ручной отметки; null — помнит только месяц',
    nullable: true,
    example: 14,
  })
  visitDay: number | null;

  /**
   * Крестик «отменить отметку» — только у своей ручной строки.
   *
   * Поход отменить нельзя: он остаётся фактом. Свою ручную отметку человек
   * убирает сам, и это же освобождает кнопку «Я здесь был» обратно.
   */
  @ApiProperty({
    description: 'Можно ли снять отметку: своя ручная строка',
    example: false,
  })
  canCancel: boolean;
}

/**
 * Ограниченный список с общим числом найденного.
 *
 * Отдельный класс на каждый список, а не общий generic: Nest Swagger
 * не умеет выводить схемы дженериков, а документировать ответ надо.
 */
export class ObjectRelationTripsDto {
  @ApiProperty({ description: 'Походы, свежие сверху', type: [ObjectRelationTripDto] })
  items: ObjectRelationTripDto[];

  @ApiProperty({
    description: 'Сколько походов подходит всего — может быть больше items.length',
    example: 12,
  })
  total: number;
}

export class ObjectRelationPeopleDto {
  @ApiProperty({ description: 'Люди, свежие сверху', type: [ObjectRelationPersonDto] })
  items: ObjectRelationPersonDto[];

  @ApiProperty({
    description: 'Сколько людей подходит всего — может быть больше items.length',
    example: 3,
  })
  total: number;

  /**
   * Сколько всего настоящих пользователей (04.12.2026).
   *
   * Заказчик: в заголовке секции «2 БЫВАЛЫХ (50,01% от всех)». Знаменатель —
   * все живые аккаунты без виртуальных: «от всех» — от всех людей сайта,
   * а не от участников походов. Считает сервер, потому что клиент видит
   * только усечённый список и общего числа пользователей не знает.
   */
  @ApiProperty({
    description: 'Всего пользователей с аккаунтом — знаменатель доли',
    example: 390,
  })
  usersTotal: number;

  @ApiProperty({
    description: 'Доля бывалых от всех пользователей, проценты, 2 знака',
    example: 0.51,
  })
  sharePercent: number;

  /**
   * Смотрящий уже бывал здесь — походом или своей отметкой.
   *
   * Кнопку «Я здесь был» показывать не надо. Отдельное поле, а не поиск
   * себя в `items`: список усечён на 200 строк, и у популярной вершины
   * своя строка может в него не попасть.
   */
  @ApiProperty({
    description: 'Смотрящий уже отмечен здесь — кнопку не показывать',
    example: false,
  })
  viewerVisited: boolean;
}

export class ObjectRelationsDto {
  @ApiProperty({ description: 'Походы, в чьих маршрутах есть объект' })
  trips: ObjectRelationTripsDto;

  @ApiProperty({ description: 'Участники завершённых походов в эти места' })
  people: ObjectRelationPeopleDto;
}

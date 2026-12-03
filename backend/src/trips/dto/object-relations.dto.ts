import { ApiProperty } from '@nestjs/swagger';

/**
 * Походы и люди вокруг объекта справочника (03.12.2026).
 *
 * Заказчик: под карточкой объекта — два списка. Первый отвечает на вопрос
 * «кто и когда ходил в эти места», второй — «кто там был». Это **не**
 * карточки ленты: ни анонса, ни состава, ни цен, ни маршрута. Наружу уходит
 * только то, что нужно строке списка: цель похода и даты, имя и аватарка
 * человека, дата его последнего похода сюда.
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
export class ObjectRelationTripDto {
  @ApiProperty({ description: 'Id похода', example: '1674' })
  id: string;

  @ApiProperty({
    description: 'Имя цели похода — им поход и называется',
    example: 'Витязь',
  })
  title: string;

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
    description: 'Когда поход завершён. null — ещё не завершён',
    nullable: true,
  })
  completedAt: string | null;

  @ApiProperty({
    description:
      'Когда поход отменён. null — не отменён. Отменённый поход остаётся в списке: объект был в его маршруте',
    nullable: true,
  })
  cancelledAt: string | null;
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

  @ApiProperty({
    description: 'Дата последнего завершённого похода сюда — по ней и порядок',
    example: '2026-11-14T05:00:00.000Z',
  })
  lastTripAt: string;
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
}

export class ObjectRelationsDto {
  @ApiProperty({ description: 'Походы, в чьих маршрутах есть объект' })
  trips: ObjectRelationTripsDto;

  @ApiProperty({ description: 'Участники завершённых походов в эти места' })
  people: ObjectRelationPeopleDto;
}

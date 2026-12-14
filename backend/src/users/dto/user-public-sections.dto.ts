import { ApiProperty } from '@nestjs/swagger';

import type { TripStatus } from '../../trips/trip.types';
import { PublicTracesDto } from './public-traces.dto';
import { SportExperienceResponseDto } from './sport-experience-response.dto';

/**
 * Публичные разделы чужого профиля (02.12.2026) — часть 6 переработки
 * переписки, исходный шаг «Походы», «Общие походы», «Одногруппники».
 *
 * **Это не `TripResponseDto` и не `PublicUser`.** В чужом профиле нет ни
 * залога, ни цены, ни маршрута с требованиями, ни личных сумм: раздел
 * отвечает на вопрос «куда человек ходил и с кем», а не «сколько он
 * заплатил». Поэтому карточка похода — короткая выжимка, и новых полей
 * в публичный профиль (`GET /users/:id`) шаг не добавляет: у него уже
 * есть свой контракт «только имя, аватарка, город и „на сайте с“».
 *
 * Даты — строки ISO 8601, как и во всех ответах API: `node-postgres`
 * отдаёт `timestamptz` объектом `Date`, и сериализовать его должен слой,
 * который знает, что это ответ наружу, а не база.
 */
export class PublicTripCardDto {
  @ApiProperty({ description: 'Id похода', example: '1674' })
  id: string;

  @ApiProperty({
    description: 'Id цели из справочника объектов',
    example: '716',
  })
  goalObjectId: string;

  @ApiProperty({
    description: 'Имя цели похода. null — цель не найдена в справочнике',
    example: 'Витязь',
    nullable: true,
  })
  goalName: string | null;

  @ApiProperty({
    description: 'Тип цели из справочника',
    example: 'скальник',
    nullable: true,
  })
  goalType: string | null;

  @ApiProperty({
    description: 'Начало похода по решению организатора',
    example: '2027-05-05T01:00:00.000Z',
    nullable: true,
  })
  startsAt: string | null;

  @ApiProperty({
    description: 'Конец похода по решению организатора',
    example: '2027-05-09T10:00:00.000Z',
    nullable: true,
  })
  endsAt: string | null;

  @ApiProperty({
    description: 'Стадия подготовки',
    enum: ['idea', 'planning', 'decided'],
    example: 'decided',
  })
  status: TripStatus;

  @ApiProperty({
    description: 'Когда поход завершён. null — ещё не завершён',
    nullable: true,
  })
  completedAt: string | null;

  @ApiProperty({
    description: 'Смотрит ли человек, чей профиль открыт, этот поход как организатор',
    example: false,
  })
  isOrganizer: boolean;

  @ApiProperty({
    description: 'Коммерческий поход — слово в карточке, без суммы',
    example: false,
  })
  isCommercial: boolean;
}

/**
 * Одногруппник в чужом профиле.
 *
 * Считается, а не хранится: оба `going`, поход завершён и не отменён —
 * то же правило, что у одноимённой секции «Контактов». Личные исключения
 * владельца профиля здесь **не применяются**: это его настройка списка,
 * а не блокировка человека, и публичный раздел не должен зависеть от
 * чужого личного фильтра.
 */
export class PublicTripMateDto {
  @ApiProperty({ description: 'Id человека', example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50' })
  userId: string;

  @ApiProperty({ description: 'Имя человека', example: 'Анна' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка', nullable: true })
  avatarUrl: string | null;

  @ApiProperty({ description: 'Сколько совместных завершённых походов', example: 3 })
  tripsCount: number;

  @ApiProperty({
    description: 'Когда был последний совместный завершённый поход',
    example: '2026-09-14T10:00:00.000Z',
  })
  lastTripAt: string;
}

/**
 * Завершённый поход в разделе «Достижения» (03.12.2026).
 *
 * Заказчик: «В Достижения будут попадать завершённые походы… отображаем
 * тип, даты, цель». Это **не** `PublicTripCardDto`: там карточка отвечает
 * на вопрос «куда и когда», а здесь поход — строка послужного списка.
 * Поэтому нет ни статуса, ни организаторства, ни коммерции: только вид
 * похода, даты и цель.
 *
 * **Закрытый поход не прячет факт участия.** Заказчик: «даже если поход
 * скрыт от общественности, активность участника публикуется — на диване
 * не лежал, а где был не ваше дело». Поэтому карточка приходит и тогда,
 * когда смотрящему поход не виден (`canOpen: false`), но имя цели в этом
 * случае не отдаётся: `goalName: null`, и интерфейс пишет «цель скрыта».
 * Тип и даты остаются — они не выдают место.
 */
export class PublicActivityTripDto {
  @ApiProperty({ description: 'Id похода', example: '1674' })
  id: string;

  @ApiProperty({
    description:
      'Имя цели. null — поход скрыт от смотрящего: факт участия виден, цель нет',
    example: 'Витязь',
    nullable: true,
  })
  goalName: string | null;

  @ApiProperty({
    description: 'Начало похода по плану',
    example: '2026-09-12T01:00:00.000Z',
    nullable: true,
  })
  startsAt: string | null;

  @ApiProperty({
    description: 'Конец похода по плану',
    example: '2026-09-14T10:00:00.000Z',
    nullable: true,
  })
  endsAt: string | null;

  @ApiProperty({
    description: 'Когда поход завершён — по этой отметке и сортировка',
    example: '2026-09-14T12:00:00.000Z',
  })
  completedAt: string;

  @ApiProperty({
    description:
      'Можно ли открыть поход смотрящему. false — карточка без ссылки, цель скрыта',
    example: true,
  })
  canOpen: boolean;

  @ApiProperty({
    description: 'Типы похода словами: «Пеший поход», «Водный»',
    type: [String],
    example: ['Пеший поход'],
  })
  activityTypes: string[];
}

/**
 * Кулинарная книга в публичном профиле (14.12.2026).
 *
 * Пока только цифра: по ней вкладка «Кулинарная книга» решает, показывать
 * ли себя. Сами рецепты приезжают отдельным `GET /users/:id/dishes` —
 * они тяжелее (состав и вес), и грузить их всем, кто открыл профиль,
 * незачем. Ключ называется `dishes`: фронт ждёт `dishes.publishedCount`.
 */
export class PublicDishesDto {
  @ApiProperty({ description: 'Сколько рецептов человек опубликовал', example: 2 })
  publishedCount: number;
}

/**
 * Ответ `GET /api/users/:id/public-sections`.
 *
 * Один запрос на все публичные разделы: страница профиля и её подразделы
 * читают один и тот же ответ, и отдельные запросы дали бы несколько
 * состояний загрузки на одном экране.
 *
 * `sharedTrips` — походы, где **оба** идут (`going`), включая личные:
 * смотрящий в них участник, а видимость личного похода для участника —
 * обычное правило проекта. Пусто у своего профиля: «общий поход с самим
 * собой» не поход.
 *
 * `sportExperience` — публичная часть спортивного опыта (раздел
 * «Достижения», 02.12.2026): разряды, категории, инструкторские допущения,
 * ссылка на лицензию и особые достижения. Пустые поля остаются `null`,
 * секции целиком пустые прячет интерфейс: гость видит только заполненное.
 * Пищевые ограничения, аллергии и телефон сюда не попадают.
 *
 * `activityTrips` — завершённые походы человека, где он **шёл** (`going`),
 * свежие сверху. В отличие от `trips`, сюда попадают и закрытые походы:
 * участие — публичный факт, скрывается только цель (см.
 * `PublicActivityTripDto`).
 */
export class UserPublicSectionsDto {
  @ApiProperty({
    description: 'Походы человека, видимые смотрящему: публичные или где он участник',
    type: [PublicTripCardDto],
  })
  trips: PublicTripCardDto[];

  @ApiProperty({
    description: 'Походы, где и смотрящий, и человек идут',
    type: [PublicTripCardDto],
  })
  sharedTrips: PublicTripCardDto[];

  @ApiProperty({
    description: 'С кем человек сходил в завершённые походы',
    type: [PublicTripMateDto],
  })
  tripMates: PublicTripMateDto[];

  @ApiProperty({
    description:
      'Спортивный опыт для раздела «Достижения». null — человек ничего не заполнял',
    type: () => SportExperienceResponseDto,
    nullable: true,
  })
  sportExperience: SportExperienceResponseDto | null;

  @ApiProperty({
    description:
      'Завершённые походы, в которых человек шёл. Закрытые тоже здесь, но с скрытой целью',
    type: [PublicActivityTripDto],
  })
  activityTrips: PublicActivityTripDto[];

  @ApiProperty({
    description:
      '«Следы»: объекты из завершённых походов и отметок «я здесь был», по районам и типам',
    type: () => PublicTracesDto,
  })
  traces: PublicTracesDto;

  @ApiProperty({
    description: 'Опубликованные рецепты: по счётчику показывается вкладка книги',
    type: () => PublicDishesDto,
  })
  dishes: PublicDishesDto;
}

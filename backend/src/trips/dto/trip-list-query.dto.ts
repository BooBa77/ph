import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

import {
  TRIP_FILTER_STATUSES,
  type TripFilterStatus,
} from '../trip-filter.types';
import {
  TRIP_LIST_SORTS,
  TRIP_STATUSES,
  TRIP_WHEN_VALUES,
  type TripStatus,
  type TripWhen,
  type TripListSort,
} from '../trip.types';

/**
 * Булев параметр строки запроса.
 *
 * В URL всё строки, поэтому `?mine=true` приезжает как `'true'`, и без
 * преобразования `@IsBoolean` отверг бы его. Неверное значение **не
 * превращается в `false` молча** — оно остаётся как есть, и валидатор
 * отдаёт 400: «`?mine=yes`» это опечатка клиента, а не «нет».
 */
const queryBoolean = () =>
  Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  });

/**
 * Многозначный параметр: `?status=idea&status=decided`.
 *
 * Повторяющийся параметр приезжает массивом, одиночный — строкой.
 * Приводим к массиву всегда, чтобы старые ссылки с одним значением
 * продолжали работать без отдельной ветки.
 */
const queryArray = () =>
  Transform(({ value }) => {
    if (value === undefined) return undefined;
    return Array.isArray(value) ? value : [value];
  });

/** То же, но числами: `?activityTypeIds=1&activityTypeIds=4`. */
const queryNumbers = () =>
  Transform(({ value }) => {
    if (value === undefined) return undefined;
    const list = Array.isArray(value) ? value : [value];
    return list.map((item) => Number(item));
  });

/**
 * Фильтры списка походов.
 *
 * Все необязательны: без параметров это лента — публичные нескончаемые
 * походы, сначала ближайшие. Видимость учитывается всегда и параметром
 * не управляется: приватный поход постороннему не показывается ни при
 * каком наборе фильтров.
 */
export class TripListQueryDto {
  @ApiProperty({
    description:
      'Объект справочника: поход, у которого это цель **или** который упоминает его в маршруте',
    example: 10,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Объект должен быть id из справочника' })
  @Min(1, { message: 'Объект должен быть id из справочника' })
  objectId?: number;

  @ApiProperty({
    description: 'Походы с этой активностью',
    example: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Активность должна быть id из справочника' })
  @Min(1, { message: 'Активность должна быть id из справочника' })
  activityTypeId?: number;

  @ApiProperty({
    description: 'Стадия подготовки',
    enum: TRIP_STATUSES,
    required: false,
  })
  @IsOptional()
  @IsIn(TRIP_STATUSES, { message: 'Недопустимый статус похода' })
  status?: TripStatus;

  @ApiProperty({
    description: 'Только коммерческие или только некоммерческие',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Признак коммерции должен быть true или false' })
  isCommercial?: boolean;

  @ApiProperty({
    description: 'Только официальные или только неофициальные',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Признак официального похода должен быть true или false' })
  isOfficial?: boolean;

  @ApiProperty({
    description:
      'Когда: weekend — следующие выходные, past_weekend — прошедшие, ' +
      'ongoing — идёт, upcoming — впереди, past — прошёл, undated — без дат. ' +
      'Параметр повторяемый: значения складываются по «ИЛИ»',
    enum: TRIP_WHEN_VALUES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: '«Когда» должен быть списком значений' })
  @ArrayMaxSize(20, { message: 'Слишком много значений «когда»' })
  @IsIn(TRIP_WHEN_VALUES, { each: true, message: 'Недопустимое значение «когда»' })
  when?: TripWhen[];

  @ApiProperty({
    description:
      'Произвольные диапазоны дат, `ГГГГ-ММ-ДД..ГГГГ-ММ-ДД`; границы включительно, ' +
      'значения складываются по «ИЛИ»',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Диапазоны дат должны быть списком' })
  @ArrayMaxSize(20, { message: 'Слишком много диапазонов дат' })
  @Matches(/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/, {
    each: true,
    message: 'Диапазон дат задаётся как ГГГГ-ММ-ДД..ГГГГ-ММ-ДД',
  })
  range?: string[];

  @ApiProperty({
    description: 'Типы активности: повторяемый параметр, значения по «ИЛИ»',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryNumbers()
  @IsArray({ message: 'Типы активности должны быть списком' })
  @ArrayMaxSize(50, { message: 'Слишком много типов активности' })
  @IsInt({ each: true, message: 'Тип активности должен быть id из справочника' })
  @Min(1, { each: true, message: 'Тип активности должен быть id из справочника' })
  activityTypeIds?: number[];

  @ApiProperty({
    description:
      'Готовность похода: повторяемый параметр, значения по «ИЛИ». ' +
      'Пять состояний: idea, planning, decided, completed, cancelled — ' +
      'последние два считаются по completed_at/cancelled_at',
    enum: TRIP_FILTER_STATUSES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Готовность должна быть списком' })
  @ArrayMaxSize(20, { message: 'Слишком много значений готовности' })
  @IsIn(TRIP_FILTER_STATUSES, { each: true, message: 'Недопустимая готовность похода' })
  statuses?: TripFilterStatus[];

  @ApiProperty({
    description:
      'Цели походов: повторяемый параметр. Поход подходит, если это его цель ' +
      'или объект упомянут в маршруте',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Цели должны быть списком' })
  @ArrayMaxSize(50, { message: 'Слишком много целей' })
  @Matches(/^\d+$/, { each: true, message: 'Цель должна быть id из справочника' })
  goalObjectIds?: string[];

  @ApiProperty({
    description:
      'Походы, где идёт хотя бы один из этих людей. Повторяемый параметр',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Интересные участники должны быть списком' })
  @ArrayMaxSize(100, { message: 'Слишком много людей в фильтре' })
  @IsUUID('4', { each: true, message: 'Человек должен быть UUID пользователя' })
  interestingUserIds?: string[];

  @ApiProperty({
    description:
      'Походы с этими людьми скрываются (сильнее «интересных»). ' +
      'Повторяемый параметр',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Исключённые участники должны быть списком' })
  @ArrayMaxSize(100, { message: 'Слишком много людей в фильтре' })
  @IsUUID('4', { each: true, message: 'Человек должен быть UUID пользователя' })
  excludedUserIds?: string[];

  @ApiProperty({
    description: 'Только походы с открытым участием или только без него',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Открытое участие должно быть true или false' })
  openParticipation?: boolean;

  @ApiProperty({
    description: 'true — есть хоть одна ночёвка, false — без ночёвок',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Признак ночёвки должен быть true или false' })
  hasOvernight?: boolean;

  @ApiProperty({
    description:
      'true — только походы, где я участник (в том числе организатор); ' +
      'false — только чужие, где меня нет; без параметра — все видимые',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Признак «мои походы» должен быть true или false' })
  mine?: boolean;

  @ApiProperty({
    description: 'Только походы этого организатора',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
    required: false,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Организатор должен быть UUID пользователя' })
  organizerUserId?: string;

  @ApiProperty({
    description:
      'true — только походы для офлайн-копии: решённые, не закончившиеся ' +
      'и где я иду; false — обычная лента (параметр не нужен)',
    example: true,
    required: false,
  })
  @IsOptional()
  @queryBoolean()
  @IsBoolean({ message: 'Признак «для офлайна» должен быть true или false' })
  offline?: boolean;

  @ApiProperty({
    description:
      'Порядок: starts — сначала ближайшие по датам (по умолчанию); ' +
      'edited — по последнему редактированию свойств, которые наблюдаются ' +
      'фильтрами шаблонов (свежие правки сверху)',
    enum: TRIP_LIST_SORTS,
    required: false,
  })
  @IsOptional()
  @IsIn(TRIP_LIST_SORTS, { message: 'Неизвестный порядок ленты' })
  sort?: TripListSort;

  @ApiProperty({
    description: 'Сколько походов вернуть',
    example: 20,
    default: 20,
    maximum: 50,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Размер страницы должен быть целым числом' })
  @Min(1, { message: 'Размер страницы — от 1 до 50' })
  @Max(50, { message: 'Размер страницы — от 1 до 50' })
  limit?: number;

  @ApiProperty({
    description: 'Сколько походов пропустить',
    example: 0,
    default: 0,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Смещение должно быть целым числом' })
  @Min(0, { message: 'Смещение не может быть отрицательным' })
  offset?: number;
}

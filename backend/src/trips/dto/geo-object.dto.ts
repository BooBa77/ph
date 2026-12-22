import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import type { GeoObject } from '../entities/geo-object.entity';

/**
 * Объект справочника наружу.
 *
 * `parentName` вкладывается, хотя наружу мог бы уйти один `parentId`:
 * у объектов региона имена повторяются («скальник Витязь» есть не только
 * на Олхинском плато), и выбирать цель в списке, где написано просто
 * «Витязь», невозможно — нужен родитель рядом с именем.
 */
/**
 * Автор объекта наружу (05.12.2026).
 *
 * Только то, что нужно карточке: имя, аватарка и id для проверки «это мой
 * объект». Почты и города здесь нет — карточка справочника не профайл.
 */
export class GeoObjectAuthorDto {
  @ApiProperty({ description: 'Id автора', example: '90ca6b06-…' })
  id: string;

  @ApiProperty({ description: 'Имя автора', example: 'Борис' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  static from(user: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
  }): GeoObjectAuthorDto {
    return {
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }
}

export class GeoObjectDto {
  @ApiProperty({ description: 'Id объекта', example: '10' })
  id: string;

  @ApiProperty({ description: 'Имя объекта', example: 'Витязь' })
  name: string;

  /**
   * Имя с ударением для показа (04.12.2026). Почти всегда `null`:
   * заполняется у названий, где ударение меняет произношение (бурятские).
   * Карточка показывает его рядом с рабочим именем: «Хабарай (Хабара́й)».
   */
  @ApiProperty({
    description: 'Имя с ударением для показа',
    example: 'Хабара́й',
    nullable: true,
  })
  nameStressed: string | null;

  @ApiProperty({ description: 'Тип объекта', example: 'скальник' })
  type: string;

  @ApiProperty({
    description: 'Ссылка на внешнюю страницу объекта',
    example: 'https://nature.baikal.ru/obj.shtml?obj=skala&id=vityaz',
    nullable: true,
  })
  url: string | null;

  /**
   * Координаты объекта (03.12.2026) — главное, ради чего сделан раздел
   * «Объекты». `null` — у сайта их нет: выдумывать нельзя, в горах по
   * выдуманной точке ходят не туда.
   */
  @ApiProperty({
    description: 'Широта, градусы WGS 84',
    example: 51.719281,
    nullable: true,
  })
  latitude: number | null;

  @ApiProperty({
    description: 'Долгота, градусы WGS 84',
    example: 100.596998,
    nullable: true,
  })
  longitude: number | null;

  /**
   * Происхождение координат: `exact` — GPS-точка сайта, `scheme` — пересчёт
   * со схемы района (приближение). Фронтенд по нему решает, показывать ли
   * «≈» и подпись «по схеме сайта»: точность — часть данных, а не оформления.
   */
  @ApiProperty({
    description: 'Источник координат: exact или scheme',
    enum: ['exact', 'scheme'],
    nullable: true,
  })
  coordSource: 'exact' | 'scheme' | null;

  /**
   * Масштаб карты (04.12.2026). `null` — прежнее правило фронтенда:
   * 13 для точных координат, 12 для приближённых. У озёр — 13 по умолчанию.
   */
  @ApiProperty({
    description: 'Зум карты nakarte.me (1…19)',
    example: 13,
    nullable: true,
  })
  mapScale: number | null;

  @ApiProperty({
    description: 'Id родителя в иерархии справочника',
    example: '9',
    nullable: true,
  })
  parentId: string | null;

  @ApiProperty({
    description:
      'Имя родителя — чтобы различать одинаковые имена в разных районах',
    example: 'Олхинское плато',
    nullable: true,
  })
  parentName: string | null;

  /**
   * Автор объекта (05.12.2026). `null` — объект с nature.baikal.ru:
   * в карточке вместо автора показывается ссылка на сайт.
   */
  @ApiProperty({
    description: 'Автор объекта. null — объект импортирован с сайта',
    type: () => GeoObjectAuthorDto,
    nullable: true,
  })
  author: GeoObjectAuthorDto | null;

  /** Дата создания; `null` — объект был в справочнике до 05.12.2026. */
  @ApiProperty({
    description: 'Дата создания объекта',
    example: '2026-12-05T10:15:00.000Z',
    nullable: true,
  })
  createdAt: string | null;

  /**
   * Мягкое удаление (22.12.2026): `null` — объект в справочнике, дата —
   * удалён и виден только в истории (имя цели, следы, старые фильтры).
   */
  @ApiProperty({
    description: 'Когда объект мягко удалён; null — действующий',
    example: null,
    nullable: true,
  })
  deletedAt: string | null;

  static from(object: GeoObject): GeoObjectDto {
    return {
      id: object.id,
      name: object.name,
      nameStressed: object.nameStressed,
      type: object.type,
      url: object.url,
      latitude: object.latitude,
      longitude: object.longitude,
      coordSource: object.coordSource,
      mapScale: object.mapScale,
      parentId: object.parentId,
      parentName: object.parent?.name ?? null,
      author: object.author ? GeoObjectAuthorDto.from(object.author) : null,
      createdAt: object.createdAt?.toISOString() ?? null,
      deletedAt: object.deletedAt?.toISOString() ?? null,
    };
  }
}

export class GeoObjectListDto {
  @ApiProperty({ description: 'Найденные объекты', type: [GeoObjectDto] })
  objects: GeoObjectDto[];
}

/**
 * Параметры `GET /api/objects`.
 *
 * `search` ищет подстроку в имени, а не только с начала: объект ищут
 * по слову, которое помнят («Витязь»), и требовать совпадения с начала
 * значило бы заставлять вспоминать, с чего имя начинается.
 */
export class GeoObjectQueryDto {
  @ApiProperty({
    description: 'Подстрока имени',
    example: 'Витязь',
    maxLength: 100,
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Поисковая строка должна быть строкой' })
  @MaxLength(100, {
    message: 'Поисковая строка не должна превышать 100 символов',
  })
  search?: string;

  /**
   * Конкретные объекты по id, через запятую.
   *
   * Нужны там, где текст уже написан и содержит ссылки `[[object:N]]`:
   * показать в маршруте имя объекта можно, только зная его. Искать каждый
   * по одному — двадцать запросов на один поход.
   *
   * Строкой, а не массивом: в адресе это естественнее (`?ids=1,2,3`),
   * а разбор — одна строка в сервисе.
   */
  @ApiProperty({
    description: 'Id объектов через запятую',
    example: '1,2,3',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Список id должен быть строкой' })
  @MaxLength(2000, { message: 'Список id слишком длинный' })
  ids?: string;

  /**
   * Тип объекта: «район» — чтобы исследователь выбрал район из полного
   * списка, а не искал по подстроке и не натыкался на вершину с тем же
   * именем. Фильтр точный, не подстрока: типы в справочнике короткие.
   */
  @ApiProperty({
    description: 'Тип объекта',
    example: 'район',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Тип должен быть строкой' })
  @MaxLength(50, { message: 'Тип не длиннее 50 символов' })
  type?: string;

  /**
   * Объекты, созданные конкретным человеком (06.12.2026).
   *
   * Заказчик: в разделе «Объекты» — секция «Мои объекты», а в чужом профиле —
   * те же объекты этого человека. Фильтр по автору, а не отдельная ручка:
   * формат ответа тот же (`GeoObjectDto`), отличается только выборка.
   * `author_user_id` пишется при создании объекта исследователем; у импорта
   * с nature.baikal.ru он `NULL`, поэтому под фильтр такие объекты не попадают.
   */
  @ApiProperty({
    description: 'Id автора: вернуть созданные им объекты',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
    required: false,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Id автора должен быть UUID' })
  author?: string;

  /**
   * Маршруты — объекты-зеркала (22.12.2026). В «Объектах» и обычном
   * выборе их нет; флаг нужен фильтру цели похода, где маршрут выбирается
   * наравне с объектом.
   */
  @ApiProperty({
    description: 'Включить объекты-зеркала маршрутов',
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean({ message: 'Флаг «включить маршруты» должен быть true или false' })
  includeRoutes?: boolean;

  /**
   * Удалённые объекты нужны фильтру цели похода: у старых походов цель
   * может быть снята с витрины, а найти их всё равно надо.
   */
  @ApiProperty({
    description: 'Включить мягко удалённые объекты',
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean({ message: 'Флаг «включить удалённые» должен быть true или false' })
  includeDeleted?: boolean;

  @ApiProperty({
    description: 'Сколько объектов вернуть',
    example: 50,
    default: 50,
    maximum: 200,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Размер страницы должен быть целым числом' })
  @Min(1, { message: 'Размер страницы — от 1 до 200' })
  @Max(200, { message: 'Размер страницы — от 1 до 200' })
  limit?: number;
}

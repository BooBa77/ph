import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { DishDto } from './meal.dto';

/**
 * Автор блюда в поиске.
 *
 * Только публичная часть профиля: id, имя и аватарка. Ни города, ни
 * «на сайте с» — карточку рецепта они не украшают, а лишнее поле
 * в публичном ответе однажды утечёт дальше.
 */
export class DishAuthorDto {
  @ApiProperty({ description: 'Id автора', example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50' })
  id: string;

  @ApiProperty({ description: 'Имя автора', example: 'Анна' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка автора', nullable: true })
  avatarUrl: string | null;
}

/**
 * Блюдо в поиске: та же карточка, что в книге, плюс автор.
 *
 * Наследование, а не копия полей: карточка рецепта должна выглядеть
 * одинаково в книге, у чужого профиля и в поиске — иначе фронт завёл бы
 * два рендера одного и того же.
 */
export class DishSearchItemDto extends DishDto {
  @ApiProperty({ description: 'Автор рецепта', type: () => DishAuthorDto })
  author: DishAuthorDto;

  static fromDish(dish: DishDto, author: DishAuthorDto): DishSearchItemDto {
    return Object.assign(new DishSearchItemDto(), dish, { author });
  }
}

/** Ответ `GET /api/dishes/search`. */
export class DishSearchListDto {
  @ApiProperty({ description: 'Найденные блюда', type: [DishSearchItemDto] })
  dishes: DishSearchItemDto[];

  @ApiProperty({ description: 'Сколько всего подходит под фильтры', example: 42 })
  total: number;

  @ApiProperty({ description: 'Сколько отдано за этот запрос', example: 20 })
  limit: number;

  @ApiProperty({ description: 'Сколько пропущено', example: 0 })
  offset: number;
}

/**
 * Параметры `GET /api/dishes/search`.
 *
 * Всё приходит строками (query string), поэтому числа и флаги приводит
 * сервис: `true`/`false`, id через запятую, коды групп через запятую.
 * Явные `@IsIn` на перечислениях отсекают мусор до сервиса, чтобы ошибка
 * была 400 с понятным текстом, а не 500 от базы.
 */
export class DishSearchQueryDto {
  @ApiProperty({
    description:
      'Коды групп автора через запятую: porridge, soup, salad, drink, other. По умолчанию четыре публикуемых',
    required: false,
    example: 'porridge,soup',
  })
  @IsOptional()
  @IsString({ message: 'groups — строка кодов через запятую' })
  @MaxLength(200, { message: 'Слишком длинный список групп' })
  groups?: string;

  @ApiProperty({
    description: 'Только мясные (true) или только немясные (false) блюда. По умолчанию true',
    required: false,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'meat — true или false' })
  meat?: 'true' | 'false';

  @ApiProperty({
    description: 'Id продуктов через запятую: в блюде есть хотя бы один из них',
    required: false,
    example: '7,22',
  })
  @IsOptional()
  @IsString({ message: 'include — id продуктов через запятую' })
  @MaxLength(500, { message: 'Слишком длинный список include' })
  include?: string;

  @ApiProperty({
    description: 'Id продуктов через запятую: ни одного из них в блюде быть не должно',
    required: false,
    example: '18',
  })
  @IsOptional()
  @IsString({ message: 'exclude — id продуктов через запятую' })
  @MaxLength(500, { message: 'Слишком длинный список exclude' })
  exclude?: string;

  @ApiProperty({
    description: 'Id авторов через запятую: этих авторов исключить',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'authors — id авторов через запятую' })
  @MaxLength(1000, { message: 'Слишком длинный список авторов' })
  authors?: string;

  @ApiProperty({
    description: 'Подстрока названия блюда. % и _ ищутся буквально',
    required: false,
    maxLength: 120,
  })
  @IsOptional()
  @IsString({ message: 'q — строка поиска' })
  @MaxLength(120, { message: 'Строка поиска не должна превышать 120 символов' })
  q?: string;

  @ApiProperty({
    description: 'Сортировка: date — по дате публикации, popular — по рейтингу',
    required: false,
    enum: ['date', 'popular'],
    default: 'date',
  })
  @IsOptional()
  @IsIn(['date', 'popular'], { message: 'sort: date или popular' })
  sort?: 'date' | 'popular';

  @ApiProperty({
    description: 'Сколько отдать за запрос, максимум 50',
    required: false,
    default: 20,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit — целое число' })
  @Min(1, { message: 'limit должен быть больше нуля' })
  limit?: number;

  @ApiProperty({ description: 'Сколько пропустить', required: false, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'offset — целое число' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}

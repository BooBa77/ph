import { ApiProperty } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import type { User } from '../entities/user.entity';

/**
 * Поиск людей по имени — для приглашения в поход.
 *
 * **Пустой запрос не отдаёт никого.** Тот же принцип, что у справочника
 * объектов: список всех пользователей — это не выбор, а простыня, и
 * показывать его по пустому полю нечего.
 *
 * Минимальная длина — два символа. Одна буква найдёт пол-сайта, и такое
 * «приглашение» ничего не выбирает; клиент до этого порога просто
 * не делает запрос, а сервер на всякий случай отвечает 400.
 */
export class UserSearchQueryDto {
  @ApiProperty({
    description: 'Подстрока имени: от двух символов',
    example: 'бооб',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Поиск должен быть строкой' })
  @MinLength(2, { message: 'Для поиска нужно хотя бы два символа' })
  search?: string;
}

/**
 * Человек в результатах поиска — только публичная часть профиля.
 *
 * Ни email, ни города, ни спортивного опыта: чтобы позвать в поход, нужны
 * имя и лицо. Всё остальное человек показывает сам, в своём профиле.
 */
export class UserSearchResultDto {
  @ApiProperty({ description: 'Id пользователя', example: '90ca6b06-…' })
  id: string;

  @ApiProperty({ description: 'Отображаемое имя', example: 'booba' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  static from(user: User): UserSearchResultDto {
    return {
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }
}

export class UserSearchListDto {
  @ApiProperty({ description: 'Найденные люди', type: [UserSearchResultDto] })
  users: UserSearchResultDto[];
}

/** Один UUID в списке `ids`. */
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

/** Список UUID через запятую — столько, сколько влезает в один `IN`. */
const UUID_LIST = new RegExp(`^${UUID}(,${UUID})*$`);

/**
 * Люди по списку id — для имён в тексте сообщений (02.12.2026).
 *
 * Сообщение хранит не имя, а токен `[[user:UUID]]`: имя могло смениться,
 * а текст — нет. Чтобы показать в переписке имя, а не uuid, клиент забирает
 * подписи одним запросом. Отдельная ручка, а не `GET /users/:id` на каждого:
 * в чате легко встретить десяток упоминаний, и десяток запросов на экран —
 * это не «мелочь», а задержка.
 *
 * Формат — строка через запятую, а не массив: `@Query()` без
 * `class-transformer` дал бы строку, а `ids[]=…` в адресе читается хуже.
 * Пустой список допустим и означает «никого»: клиент не зовёт ручку зря,
 * но и 400 на пустоту был бы лишним.
 */
export class UserByIdsQueryDto {
  @ApiProperty({
    description: 'UUID через запятую',
    example: '90ca6b06-…,1f2e3d4c-…',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'ids должен быть строкой' })
  @MaxLength(4000, { message: 'Слишком много id за один запрос' })
  @Matches(UUID_LIST, { message: 'ids — UUID через запятую' })
  ids?: string;
}

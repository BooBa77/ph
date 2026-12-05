import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Экран «Географическое сообщество» (05.12.2026).
 *
 * Заказчик: назначать и отзывать группы картографов и исследователей
 * должен админ, а не SQL. Экран ищет человека по имени, показывает состав
 * групп и позволяет переключать членство. Админ здесь — тот же
 * `isAdminUser`, что у книги обмена; группы объектов ему автоматически
 * не даются.
 */
export class CommunityMemberDto {
  @ApiProperty({ description: 'Id пользователя' })
  id: string;

  @ApiProperty({ description: 'Имя' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  @ApiProperty({
    description: 'Коды групп, в которых человек состоит',
    example: ['cartographers'],
    type: [String],
  })
  groups: string[];
}

export class CommunityGroupDto {
  @ApiProperty({ description: 'Код группы', example: 'cartographers' })
  code: string;

  @ApiProperty({ description: 'Название группы', example: 'Картографы' })
  title: string;
}

export class CommunityListDto {
  @ApiProperty({ description: 'Все группы', type: [CommunityGroupDto] })
  groups: CommunityGroupDto[];

  @ApiProperty({ description: 'Участники групп', type: [CommunityMemberDto] })
  members: CommunityMemberDto[];
}

export class CommunitySearchDto {
  @ApiProperty({ description: 'Найденные люди', type: [CommunityMemberDto] })
  users: CommunityMemberDto[];
}

/**
 * Поиск человека в сообществе.
 *
 * Минимум два символа — тот же порог, что у обычного поиска людей: одна
 * буква находит пол-сайта и ничего не выбирает. Пустой запрос — пустой
 * список, а не все аккаунты.
 */
export class CommunitySearchQueryDto {
  @ApiProperty({
    description: 'Подстрока имени: от двух символов',
    example: 'Борис',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Поиск должен быть строкой' })
  @MinLength(2, { message: 'Для поиска нужно хотя бы два символа' })
  @MaxLength(50, { message: 'Поиск не длиннее 50 символов' })
  search?: string;
}

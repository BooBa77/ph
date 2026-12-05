import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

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

/**
 * Строка истории сообщества (05.12.2026).
 *
 * Одна форма на два вида событий: объектные (`object_created`,
 * `object_coordinates_refined`, `object_updated`, `object_deleted`) и
 * членство (`group_assigned`, `group_revoked`). У объектных заполнены
 * `objectId`/`objectName`, у членства — `targetName`/`groupTitle`.
 *
 * Имена — снимки из `project_history`, а не join: человек и объект могут
 * быть удалены, а строка должна читаться. `targetName` — тот, кому выдали
 * или сняли группу; у объектного события его нет.
 */
export class CommunityHistoryItemDto {
  @ApiProperty({ description: 'Id события, он же курсор' })
  id: string;

  @ApiProperty({ description: 'Когда произошло, ISO 8601' })
  createdAt: string;

  @ApiProperty({
    description: 'Код события',
    example: 'group_assigned',
    enum: [
      'object_created',
      'object_coordinates_refined',
      'object_updated',
      'object_deleted',
      'group_assigned',
      'group_revoked',
    ],
  })
  event: string;

  @ApiProperty({ description: 'Имя того, кто действовал' })
  actorName: string;

  @ApiProperty({
    description: 'Кому выдали или сняли группу (снимок имени)',
    nullable: true,
  })
  targetName: string | null;

  @ApiProperty({ description: 'Название группы', nullable: true })
  groupTitle: string | null;

  @ApiProperty({ description: 'Id объекта', nullable: true })
  objectId: string | null;

  @ApiProperty({ description: 'Имя объекта (снимок)', nullable: true })
  objectName: string | null;
}

export class CommunityHistoryDto {
  @ApiProperty({
    description: 'События, свежие сверху',
    type: [CommunityHistoryItemDto],
  })
  items: CommunityHistoryItemDto[];

  @ApiProperty({ description: 'Есть ли ещё события глубже за курсором' })
  hasMore: boolean;
}

/**
 * Курсор истории.
 *
 * `before` — id последней полученной строки: следующие берутся строго
 * меньше него. Смещение не годится: пока листают, приходит новое событие,
 * и страница съезжает. `limit` ограничен 100: история читается глазами,
 * а не выгружается.
 */
export class CommunityHistoryQueryDto {
  @ApiProperty({
    description: 'Вернуть события с id меньше этого (курсор)',
    example: '42',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Курсор должен быть строкой' })
  @Matches(/^\d+$/, { message: 'Курсор — числовой id события' })
  before?: string;

  @ApiProperty({
    description: 'Сколько событий вернуть',
    example: 50,
    default: 50,
    maximum: 100,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Размер страницы должен быть целым числом' })
  @Min(1, { message: 'Размер страницы — от 1 до 100' })
  @Max(100, { message: 'Размер страницы — от 1 до 100' })
  limit?: number;
}

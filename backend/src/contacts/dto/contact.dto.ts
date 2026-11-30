import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, Length } from 'class-validator';

import type { User } from '../../users/entities/user.entity';

/**
 * Человек в «Контактах» (30.11.2026).
 *
 * Только то, что нужно строке списка: id, имя, аватарка. Никаких чужих
 * телефонов и карт — контакты про своих людей, а личные данные человек
 * показывает сам в профиле.
 */
export class ContactPersonDto {
  @ApiProperty({ description: 'Id пользователя' })
  userId: string;

  @ApiProperty({ description: 'Имя', example: 'Анна' })
  displayName: string;

  @ApiProperty({
    description: 'Аватарка: путь или null',
    nullable: true,
    example: null,
  })
  avatarUrl: string | null;

  static from(user: Pick<User, 'id' | 'displayName' | 'avatarUrl'>): ContactPersonDto {
    return {
      userId: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }
}

/**
 * Одногруппник — человек, с которым уже сходили в завершённый поход.
 *
 * `tripsCount` — сколько **завершённых** походов пройдено вместе; он же
 * объясняет, почему человек здесь. `lastTripAt` — дата последнего такого
 * похода: по ней список отсортирован, свежие знакомства сверху.
 */
export class TripMateDto extends ContactPersonDto {
  @ApiProperty({ description: 'Сколько завершённых походов пройдено вместе', example: 2 })
  tripsCount: number;

  @ApiProperty({ description: 'Когда последний раз были вместе в завершённом походе' })
  lastTripAt: string;
}

/**
 * Ответ секции «Одногруппники».
 *
 * `excluded` — кого человек исключил и кто пока не вернулся. Отдельный
 * список нужен для кнопки «Вернуть»: исключение — решение человека,
 * и ошибочное должно отменяться без ожидания следующего похода.
 */
export class TripMateListDto {
  @ApiProperty({ description: 'Одногруппники, включая вернувшихся', type: [TripMateDto] })
  mates: TripMateDto[];

  @ApiProperty({
    description: 'Исключённые, которые пока не вернулись',
    type: [ContactPersonDto],
  })
  excluded: ContactPersonDto[];
}

/** Человек в кастомной группе. */
export class ContactGroupMemberDto extends ContactPersonDto {
  @ApiProperty({ description: 'Когда добавлен в группу' })
  addedAt: string;
}

/** Кастомная группа контактов: имя и состав. */
export class ContactGroupDto {
  @ApiProperty({ description: 'Id группы' })
  id: string;

  @ApiProperty({ description: 'Название группы', example: 'Палаточники' })
  name: string;

  @ApiProperty({ description: 'Когда группа заведена' })
  createdAt: string;

  @ApiProperty({ description: 'Состав группы', type: [ContactGroupMemberDto] })
  members: ContactGroupMemberDto[];
}

/** Список кастомных групп человека. */
export class ContactGroupListDto {
  @ApiProperty({ description: 'Группы в порядке заведения', type: [ContactGroupDto] })
  groups: ContactGroupDto[];
}

/**
 * Имя группы — при создании и переименовании.
 *
 * `@Length(2, 60)` — то же правило, что длина колонки в базе: имя из
 * одного символа в списке не найти, а длиннее 60 оно не влезет в строку
 * заголовка группы на телефоне.
 */
export class ContactGroupNameDto {
  @ApiProperty({ description: 'Название группы', example: 'Палаточники' })
  @Length(2, 60, { message: 'Название группы — от 2 до 60 символов' })
  name: string;
}

/** Кого добавить в группу. */
export class AddContactGroupMemberDto {
  @ApiProperty({
    description: 'Id человека',
    example: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
  })
  @IsUUID('4', { message: 'Нужен корректный UUID человека' })
  userId: string;
}

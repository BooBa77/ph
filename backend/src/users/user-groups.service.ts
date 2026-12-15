import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { UserGroupMember } from './entities/user-group-member.entity';

/**
 * Коды групп, которые читает код (05.12.2026).
 *
 * Строки, а не enum: значения лежат в `user_groups` и приходят из базы.
 * Здесь — только те, о которых знает бэкенд; опечатка в коде должна быть
 * видна сразу, поэтому это литералы, а не `string`.
 */
export const USER_GROUP = {
  cartographers: 'cartographers',
  researchers: 'researchers',
  /**
   * Единая роль проверяющих гео-треков (15.12.2026): «Топографы».
   * Треки добавляют все, а проверка и удаление старых треков — на них.
   * Старые группы выше остаются для раздела «Объекты».
   */
  topographers: 'topographers',
} as const;

export type UserGroupCode = (typeof USER_GROUP)[keyof typeof USER_GROUP];

/**
 * Членство в группах пользователей.
 *
 * Проверка права — всегда запрос в базу, а не флаг в токене: снятие доступа
 * должно действовать сразу, а не после перелогина. Таблица маленькая,
 * индекс по `user_id` есть; на один запрос объекта это дешевле, чем
 * объяснять человеку, почему кнопка осталась, а ручка отвечает 403.
 */
@Injectable()
export class UserGroupsService {
  constructor(
    @InjectRepository(UserGroupMember)
    private readonly membersRepository: Repository<UserGroupMember>,
  ) {}

  /** Все коды групп человека. Пустой список — ни в одной не состоит. */
  async codesForUser(userId: string): Promise<string[]> {
    const rows = await this.membersRepository.find({
      where: { userId },
      order: { groupCode: 'ASC' },
    });

    return rows.map((row) => row.groupCode);
  }

  async isMember(userId: string, code: UserGroupCode): Promise<boolean> {
    return this.membersRepository.existsBy({ userId, groupCode: code });
  }
}

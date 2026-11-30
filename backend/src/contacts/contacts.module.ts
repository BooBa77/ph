import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../users/entities/user.entity';
import { ContactGroup } from './entities/contact-group.entity';
import { ContactGroupMember } from './entities/contact-group-member.entity';
import { ContactExclusion } from './entities/contact-exclusion.entity';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';

/**
 * «Контакты»: одногруппники и кастомные группы (30.11.2026).
 *
 * Отдельный модуль, а не часть `UsersModule`: здесь нет ни профилей,
 * ни родных, а источник данных — походы (`trip_participants`, `trips`).
 * Держать это рядом с `UsersService` значило бы тащить в «людей» знание
 * о завершении походов.
 *
 * `User` нужен для проверки «человек существует и с аккаунтом» и для
 * составов групп; походы читаются запросом через `DataSource`, поэтому
 * `TripsModule` не импортируется и цикла модулей не возникает.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ContactGroup,
      ContactGroupMember,
      ContactExclusion,
      User,
    ]),
  ],
  controllers: [ContactsController],
  providers: [ContactsService],
})
export class ContactsModule {}

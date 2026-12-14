import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { SportExperience } from './entities/sport-experience.entity';
import { DisplayNameHistory } from './entities/display-name-history.entity';
import { FamilyLink } from './entities/family-link.entity';
import { FamilyUnion } from './entities/family-union.entity';
import { FamilyUnionMember } from './entities/family-union-member.entity';
import { VirtualAccountClaim } from './entities/virtual-account-claim.entity';
import { UserGroup } from './entities/user-group.entity';
import { UserGroupMember } from './entities/user-group-member.entity';
import { UsersService } from './users.service';
import { UserGroupsService } from './user-groups.service';
import { FamilyUnionService } from './family-union.service';
import { VirtualClaimService } from './virtual-claim.service';
import { PublicSectionsService } from './public-sections.service';
import { TracesService } from './traces.service';
import { AvatarService } from './avatar.service';
import { UsersController } from './users.controller';
import { StorageModule } from '../storage/storage.module';
import { MealsModule } from '../meals/meals.module';

/**
 * Люди и родные.
 *
 * `FamilyUnionService` живёт здесь, а не в `GearModule`, хотя слияние
 * каталогов — его побочный эффект: «Контакты» не должны зависеть от
 * снаряжения, а сама операция слияния — чистая функция над
 * `EntityManager` (`gear/gear-clone.ts`). Иначе `UsersModule` и
 * `GearModule` сослались бы друг на друга, а `GearModule` уже импортирует
 * этот модуль ради `UsersService.familyComponent`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      SportExperience,
      DisplayNameHistory,
      FamilyLink,
      FamilyUnion,
      FamilyUnionMember,
      VirtualAccountClaim,
      UserGroup,
      UserGroupMember,
    ]),
    StorageModule,
    // Опубликованные рецепты в чужом профиле (14.12.2026): `GET
    // /users/:id/dishes` собирает `MealsService`. Модуль питания про
    // пользователей ничего не знает, поэтому цикла нет.
    MealsModule,
  ],
  controllers: [UsersController],
  providers: [
    UsersService,
    FamilyUnionService,
    AvatarService,
    // «Завёл аккаунт»: запрос и слияние истории (30.11.2026). Живёт здесь,
    // потому что это про `users` и `message_actions`, а не про походы;
    // ответ на кнопку зовёт `MessageActionsService` (модуль походов).
    VirtualClaimService,
    // Публичные разделы чужого профиля (02.12.2026): походы, общие походы
    // и одногруппники. Считает по таблицам походов, своего хранения нет.
    PublicSectionsService,
    // «Следы» (05.12.2026): объекты из завершённых походов и отметок
    // «я здесь был». Отдельный сервис: свой запрос и своя группировка,
    // публичные разделы только складывают ответ.
    TracesService,
    UserGroupsService,
  ],
  exports: [UsersService, VirtualClaimService, UserGroupsService],
})
export class UsersModule {}

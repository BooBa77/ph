import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { sqlValues } from '../../users/sport-experience.types';
import { User } from '../../users/entities/user.entity';
import { DISH_TEMPLATE_CODES, type DishTemplateCode } from '../meal.types';

/**
 * Группа кулинарной книги (14.12.2026).
 *
 * **Один уровень.** Системные группы (`templateCode` не NULL) есть у каждого:
 * «Каши», «Супы», «Салаты», «Напитки», «Прочее». Их нельзя переименовать,
 * удалить или переставить, «Прочее» всегда последнее. Личные группы
 * (`templateCode` NULL) человек создаёт сам; они стоят между «Напитки»
 * и «Прочее» — это задаёт `sortOrder`, а не порядок строк в базе.
 *
 * **Рецепт лежит ровно в одной группе.** Перенос — смена `group_id`
 * у блюда, а не членство в нескольких.
 *
 * Частичный уникальный индекс `(owner_user_id, template_code)` гарантирует
 * ровно одну системную группу каждого кода у человека; личные имена
 * уникальны в сервисе без учёта регистра.
 */
@Entity('dish_groups')
@Index('UQ_dish_groups_template', ['ownerUserId', 'templateCode'], {
  unique: true,
  where: '"template_code" IS NOT NULL',
})
@Index('IDX_dish_groups_owner_sort', ['ownerUserId', 'sortOrder', 'id'])
@Check('chk_dish_groups_name', `char_length(btrim("name")) BETWEEN 1 AND 100`)
@Check('chk_dish_groups_sort', `"sort_order" >= 0`)
@Check(
  'chk_dish_groups_template',
  `"template_code" IS NULL OR "template_code" IN (${sqlValues(DISH_TEMPLATE_CODES)})`,
)
export class DishGroup {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'FK_dish_groups_owner',
  })
  owner: User;

  /** Код системной группы; NULL — личная. */
  @Column({ name: 'template_code', type: 'text', nullable: true })
  templateCode: DishTemplateCode | null;

  @Column({ type: 'text' })
  name: string;

  @Column({ name: 'sort_order', type: 'int' })
  sortOrder: number;
}

/**
 * Отметка «книга инициализирована».
 *
 * Нужна, чтобы стартовые рецепты выдать **один раз новому** человеку
 * при первом открытии книги. Старым книгам (всем, кто был в базе на момент
 * миграции 132) отметка проставлена сразу: их блюда уже лежат в «Прочем»,
 * и стартовые им не приезжают. Удалённые стартовые и личные группы
 * не воскресают: `ensure` досоздаёт только недостающие системные.
 */
@Entity('dish_book_state')
export class DishBookState {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_dish_book_state_user',
  })
  user: User;

  @CreateDateColumn({ name: 'starters_granted_at', type: 'timestamptz' })
  startersGrantedAt: Date;
}

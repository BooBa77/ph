import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { DishGroup } from './dish-group.entity';

/**
 * Блюдо кулинарной книги пользователя: «каша с тушёнкой», «суп из пакета».
 *
 * **Личное**, в отличие от продуктов: у каждого своя книга. С 14.12.2026
 * блюдо, которое автор **опубликовал** (только в системной группе «Каши»,
 * «Супы», «Салаты» или «Напитки»), видно другим в поиске и публичном
 * разделе профиля; копию можно взять сколько угодно раз. Неопубликованное
 * не видит никто.
 *
 * **Группа — одна.** Рецепт лежит ровно в одной группе книги (`group_id`);
 * перенос между группами — смена этого поля. «Прочее» — группа
 * по умолчанию и приёмник блюд при удалении личной группы.
 *
 * **Рейтинг — кортежи id, а не число.** `downloaded_by` — кто брал копию
 * (один id на человека, сколько бы копий он ни сделал), `disliked_by` —
 * кому не понравилось. Рейтинг считается на чтении
 * (`cardinality(a) - cardinality(b)`) и числом не хранится: иначе число
 * и массивы однажды разошлись бы.
 *
 * **В поход блюдо попадает снимком состава**, а не ссылкой: правка рецепта
 * не переписывает ни текущий, ни прошедший поход.
 */
@Entity('dishes')
@Index('IDX_dishes_owner', ['ownerUserId', 'id'])
@Index('IDX_dishes_owner_group', ['ownerUserId', 'groupId'])
@Index('IDX_dishes_published', ['isPublished', 'publishedAt'])
@Check('chk_dishes_title', `char_length(btrim("title")) > 0`)
export class Dish {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'FK_dishes_owner',
  })
  owner: User;

  @Column({ name: 'group_id', type: 'int' })
  groupId: number;

  @ManyToOne(() => DishGroup, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'group_id',
    foreignKeyConstraintName: 'FK_dishes_group',
  })
  group: DishGroup;

  /** Название блюда: «Каша с тушёнкой». */
  @Column({ type: 'varchar', length: 120 })
  title: string;

  /** Как готовить и прочие заметки: «варить 15 минут, солить в конце». */
  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  /** Опубликованное блюдо видно другим; копия всегда не опубликована. */
  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  /** Когда опубликовали; null — никогда. Сортировка «по дате». */
  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  /** Кто брал копию: множество id, без дублей. */
  @Column({ name: 'downloaded_by', type: 'uuid', array: true, default: () => "'{}'" })
  downloadedBy: string[];

  /** Кому не понравилось: множество id, без дублей. */
  @Column({ name: 'disliked_by', type: 'uuid', array: true, default: () => "'{}'" })
  dislikedBy: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { sqlValues } from '../../users/sport-experience.types';
import {
  PRODUCT_CATEGORIES,
  PRODUCT_UNITS,
  type ProductCategory,
  type ProductUnit,
} from '../meal.types';

/**
 * Продукт — строка общесистемного справочника.
 *
 * **Не личный.** «Гречка», «тушёнка», «сгущёнка» — одни и те же у всех:
 * личный справочник означал бы, что каждый заводит свою гречку со своим
 * весом, и раскладка не смогла бы их сложить. Пополнение справочника —
 * отдельная задача (решено: будущий функционал), поэтому приложение только
 * читает эти строки; в базе ему выдан `SELECT` (см. миграцию).
 *
 * **Вес единицы обязателен.** Без него нельзя посчитать вес раскладки —
 * а именно вес и нужен в походе: «три банки тушёнки» ничего не говорят
 * рюкзаку, «три банки по 340 г» говорят.
 *
 * `name` уникально: справочник без уникальности — это справочник, в котором
 * «Гречка» и «гречка» живут отдельно.
 *
 * **Продукты похода живут не здесь.** Своя «экзотика» — это строка
 * `trip_products` со своим `owner_user_id`: справочник общий и пополняется
 * осознанно, а поход заводит свою копию. Раньше продукт похода жил здесь же
 * с `trip_id`; ветку убрали миграцией `ProductCatalogOnly`.
 */
@Entity('products')
@Unique('UQ_products_name', ['name'])
@Check('chk_products_unit', `"unit" IN (${sqlValues(PRODUCT_UNITS)})`)
@Check(
  'chk_products_category',
  `"category" IN (${sqlValues(PRODUCT_CATEGORIES)})`,
)
@Check('chk_products_weight', `"weight_per_unit_grams" >= 0`)
@Check('chk_products_name', `char_length(btrim("name")) > 0`)
export class Product {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 10 })
  unit: ProductUnit;

  /** Сколько весит одна единица: 340 г для банки тушёнки, 1 для граммов. */
  @Column({ name: 'weight_per_unit_grams', type: 'int' })
  weightPerUnitGrams: number;

  /**
   * Продукт в справочнике (админка 14.12.2026).
   *
   * Архивный продукт не предлагается в поиске и не выбирается в рецепт,
   * но старые рецепты и походы продолжают считаться: физического удаления
   * нет. Вес можно менять (рецепты пересчитаются, прошлые походы — нет:
   * в них свои копии продуктов), единицу — только пока продукт нигде
   * не используется.
   */
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  /**
   * Мясной продукт (14.12.2026).
   *
   * Мясность живёт **у продукта**, а не у строки рецепта: один продукт —
   * одно правило. В походе мясное считается на «едоков минус вегетарианцы»,
   * а снимок состава копирует флаг продукта в момент добавления блюда —
   * поэтому смена флага не переписывает прошлые походы.
   */
  @Column({ name: 'is_meat', type: 'boolean', default: false })
  isMeat: boolean;

  /**
   * Категория для админки (14.12.2026, миграция 134).
   *
   * Группирует продукты в сворачиваемые секции «Крупы», «Мясное», «Рыбное»,
   * «Овощи» и т. д. На расчёт раскладки не влияет: это навигация
   * по справочнику, а не признак продукта для похода.
   */
  @Column({ type: 'varchar', length: 20, default: 'other' })
  category: ProductCategory;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

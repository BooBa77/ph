import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { GeoObject } from './geo-object.entity';

/**
 * Ручная отметка «я здесь был» (04.12.2026).
 *
 * Одна строка на пару «объект + человек»: в списке бывалых человек
 * показывается одной строкой, последним посещением, поэтому повторная
 * отметка обновляет дату, а не заводит вторую.
 *
 * **Дата — частями, а не `date`.** «Помню только год» и «помню год и месяц» —
 * законные ответы; `date` заставил бы выдумать недостающее. Все три поля
 * `NULL` — «дату не помнит», такие строки в списке идут в конце.
 *
 * Checks объявлены и здесь, и в миграции `ObjectManualVisits`: без этого
 * `schema:log` считает constraint-ы из миграции лишними и предлагает их
 * удалить. Текст обязан совпадать с миграцией дословно.
 */
@Entity('object_visits')
@Unique('UQ_object_visits_object_user', ['objectId', 'userId'])
@Check(
  'chk_object_visits_year',
  `"visit_year" IS NULL OR ("visit_year" BETWEEN 1900 AND 2100)`,
)
@Check(
  'chk_object_visits_month',
  `"visit_month" IS NULL OR ("visit_month" BETWEEN 1 AND 12)`,
)
@Check(
  'chk_object_visits_day',
  `"visit_day" IS NULL OR ("visit_day" BETWEEN 1 AND 31)`,
)
@Check(
  'chk_object_visits_date_parts',
  `("visit_month" IS NULL OR "visit_year" IS NOT NULL) AND ("visit_day" IS NULL OR "visit_month" IS NOT NULL)`,
)
export class ObjectVisit {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /** Объект справочника. Уникальный ключ пары начинается с него. */
  @Column({ name: 'object_id', type: 'bigint' })
  objectId: string;

  @ManyToOne(() => GeoObject, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'object_id',
    foreignKeyConstraintName: 'FK_object_visits_object',
  })
  object: GeoObject;

  /** Кто отметился. Отдельный индекс — на удаление пользователя. */
  @Index('IDX_object_visits_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_object_visits_user',
  })
  user: User;

  /** Год посещения; `null` — дату не помнит. */
  @Column({ name: 'visit_year', type: 'smallint', nullable: true })
  visitYear: number | null;

  /** Месяц; без года невозможен (CHECK). */
  @Column({ name: 'visit_month', type: 'smallint', nullable: true })
  visitMonth: number | null;

  /** День; без месяца невозможен (CHECK). */
  @Column({ name: 'visit_day', type: 'smallint', nullable: true })
  visitDay: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

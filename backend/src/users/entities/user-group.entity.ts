import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
} from 'typeorm';

/**
 * Группа пользователей (05.12.2026).
 *
 * Пока их две — «Картографы» и «Исследователи», — но группа, а не флаг
 * в `users`: право выдаётся человеку, а не учётке, и завтра может появиться
 * третья. Код латиницей и неизменяемый: по нему бэкенд проверяет доступ,
 * и переименование группы не должно менять права.
 */
@Entity('user_groups')
export class UserGroup {
  @PrimaryColumn({ type: 'varchar', length: 30 })
  code: string;

  /** Человеческое название: «Картографы». Показывать в интерфейсе. */
  @Column({ type: 'varchar', length: 100 })
  title: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/**
 * Новый объект, которого ещё нет в справочнике (04.12.2026).
 *
 * Пишет только `scripts/nature-watch.mjs` (cron). Читает админка; API
 * отдаёт непросмотренные строки и умеет отметить их просмотренными.
 *
 * `objectKey` — `<район>|<раздел>|<слаг>`, тот же ключ, по которому снимок
 * сайта сверяется со справочником. Уникален: повторная проверка обновляет
 * `lastSeenAt`, а `firstSeenAt` остаётся первым днём находки.
 */
@Entity('object_site_news')
@Unique('UQ_object_site_news_key', ['objectKey'])
export class ObjectSiteNews {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'object_key', type: 'varchar', length: 300 })
  objectKey: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 50 })
  type: string;

  @Column({ type: 'varchar', length: 50 })
  region: string;

  @Column({ type: 'varchar', length: 500 })
  url: string;

  @CreateDateColumn({ name: 'first_seen_at', type: 'timestamptz' })
  firstSeenAt: Date;

  @Column({
    name: 'last_seen_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  lastSeenAt: Date;

  /** `null` — админ ещё не видел; заполнен — сообщение закрыто. */
  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Скрытие личного чата из раздела «Сообщения» (02.12.2026).
 *
 * Заказчик: правая колонка должна показывать **все** p2p-диалоги, включая
 * прочитанные, а лишние убираться крестиком. Для этого нужна отметка на
 * строке состава диалога — `hidden_at`. Скрытый чат остаётся в базе и
 * возвращается сам, когда приходит новое сообщение; после прочтения снова
 * прячется.
 *
 * **Почему не `muted_at`.** Он уже занят: «Заглушить уведомления» —
 * отдельное решение, и у групповых чатов похода оно остаётся. Переиспользовать
 * колонку значило бы, что галочка «Уведомлять об этом чате» и крестик
 * в списке управляют одним и тем же, хотя заказчик просил их развести.
 *
 * **Старые p2p с `muted_at` сбрасываются.** До этого шага скрытие личного
 * чата в ленте работало именно через `muted_at`, и такие строки выпали бы
 * из нового списка навсегда: новый список смотрит на `hidden_at`, а старая
 * отметка осталась бы висеть. Миграция обнуляет `muted_at` только у
 * `kind = 'direct'`; у чатов похода он продолжает значить «заглушить».
 */
export class ConversationHidden1792406000000 implements MigrationInterface {
  name = 'ConversationHidden1792406000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "conversation_members"
        ADD COLUMN "hidden_at" timestamptz
    `);

    await queryRunner.query(`
      UPDATE "conversation_members"
         SET "muted_at" = NULL
        FROM "conversations"
       WHERE "conversations"."id" = "conversation_members"."conversation_id"
         AND "conversations"."kind" = 'direct'
         AND "conversation_members"."muted_at" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Сброс `muted_at` не восстанавливаем: какое из значений было старым
    // «скрытием», а какое — настоящим «заглушить», уже не отличить.
    await queryRunner.query(`
      ALTER TABLE "conversation_members"
        DROP COLUMN "hidden_at"
    `);
  }
}

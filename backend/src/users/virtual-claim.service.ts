import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';

import { User } from './entities/user.entity';
import { VirtualAccountClaim } from './entities/virtual-account-claim.entity';

/** Что показать в «Контактах»: какой запрос уже висит и на кого. */
export interface VirtualClaimView {
  id: string;
  virtualUserId: string;
  virtualName: string;
  targetUserId: string;
  targetName: string;
  state: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

/** Уникальные ключи таблиц, где у человека одна строка на «место» в походе. */
const CONFLICT_STEPS: Array<{ sql: string; note: string; delete?: string }> = [
  {
    note: 'питание: место в раскладке (поход, день, приём)',
    sql: `UPDATE trip_meals m SET eater_user_id = $2
           WHERE m.eater_user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_meals r
                WHERE r.trip_id = m.trip_id AND r.eater_user_id = $2
                  AND r.day_index = m.day_index AND r.kind = m.kind)`,
    delete: `DELETE FROM trip_meals WHERE eater_user_id = $1`,
  },
  {
    note: 'питание: личный пакет продуктов (поход, имя)',
    sql: `UPDATE trip_meal_packages m SET eater_user_id = $2
           WHERE m.eater_user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_meal_packages r
                WHERE r.trip_id = m.trip_id AND r.eater_user_id = $2
                  AND r.name = m.name)`,
    delete: `DELETE FROM trip_meal_packages WHERE eater_user_id = $1`,
  },
  {
    note: 'питание: галочка «куплено» (поход, продукт)',
    sql: `UPDATE trip_meal_checks m SET eater_user_id = $2
           WHERE m.eater_user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_meal_checks r
                WHERE r.trip_id = m.trip_id AND r.eater_user_id = $2
                  AND r.product_id = m.product_id)`,
    delete: `DELETE FROM trip_meal_checks WHERE eater_user_id = $1`,
  },
  {
    note: 'бухгалтерия: доля расхода (расход, человек)',
    sql: `UPDATE trip_expense_shares m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_expense_shares r
                WHERE r.expense_id = m.expense_id AND r.user_id = $2)`,
    delete: `DELETE FROM trip_expense_shares WHERE user_id = $1`,
  },
  {
    note: 'залог: удержание (поход, человек)',
    sql: `UPDATE trip_deposit_forfeits m SET source_user_id = $2
           WHERE m.source_user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_deposit_forfeits r
                WHERE r.trip_id = m.trip_id AND r.source_user_id = $2)`,
    delete: `DELETE FROM trip_deposit_forfeits WHERE source_user_id = $1`,
  },
  {
    note: 'альманах: место в раскладке (поход, место, день)',
    sql: `UPDATE trip_almanac_entries m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_almanac_entries r
                WHERE r.trip_id = m.trip_id AND r.user_id = $2
                  AND r.placement = m.placement AND r.day_index = m.day_index)`,
    delete: `DELETE FROM trip_almanac_entries WHERE user_id = $1`,
  },
  {
    note: 'роли похода (поход, роль)',
    sql: `UPDATE trip_participant_roles m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_participant_roles r
                WHERE r.trip_id = m.trip_id AND r.user_id = $2
                  AND r.role_id = m.role_id)`,
    delete: `DELETE FROM trip_participant_roles WHERE user_id = $1`,
  },
  {
    note: 'личное снаряжение в походе (поход, вещь)',
    sql: `UPDATE trip_personal_gear m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_personal_gear r
                WHERE r.trip_id = m.trip_id AND r.gear_item_id = m.gear_item_id)`,
    delete: `DELETE FROM trip_personal_gear WHERE user_id = $1`,
  },
  {
    note: 'ночёвки: место в палатке (поход)',
    sql: `UPDATE trip_route_lodgers m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_route_lodgers r
                WHERE r.trip_id = m.trip_id AND r.user_id = $2)`,
    delete: `DELETE FROM trip_route_lodgers WHERE user_id = $1`,
  },
  {
    note: 'трансфер: место в машине (рейс)',
    sql: `UPDATE trip_transfer_passengers m SET user_id = $2
           WHERE m.user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_transfer_passengers r
                WHERE r.leg_id = m.leg_id AND r.user_id = $2)`,
    delete: `DELETE FROM trip_transfer_passengers WHERE user_id = $1`,
  },
  {
    note: 'чек-листы: личный список (поход, область)',
    sql: `UPDATE checklists m SET owner_user_id = $2
           WHERE m.owner_user_id = $1 AND m.scope = 'personal'
             AND NOT EXISTS (
               SELECT 1 FROM checklists r
                WHERE r.trip_id = m.trip_id AND r.owner_user_id = $2
                  AND r.area = m.area AND r.scope = m.scope)`,
  },
  {
    note: 'продукты: личный список (поход, имя)',
    sql: `UPDATE trip_products m SET owner_user_id = $2
           WHERE m.owner_user_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM trip_products r
                WHERE r.trip_id = m.trip_id AND r.owner_user_id = $2
                  AND r.name = m.name)`,
    delete: ``,
  },
];

/** Шаги переноса без уникальных ключей: строка просто меняет человека. */
const MOVE_STEPS: string[] = [
  `UPDATE trip_expenses SET author_user_id = $2 WHERE author_user_id = $1`,
  `UPDATE trip_compensations SET from_user_id = $2 WHERE from_user_id = $1`,
  `UPDATE trip_compensations SET to_user_id = $2 WHERE to_user_id = $1`,
  `UPDATE trip_deposit_adjustments SET user_id = $2 WHERE user_id = $1`,
  `UPDATE trip_deposit_adjustments SET source_user_id = $2 WHERE source_user_id = $1`,
  `UPDATE trip_diary_entries SET user_id = $2 WHERE user_id = $1`,
  `UPDATE trip_gear SET owner_user_id = $2 WHERE owner_user_id = $1`,
  `UPDATE trip_gear SET assigned_user_id = $2 WHERE assigned_user_id = $1`,
  `UPDATE trip_route_sleeping SET user_id = $2 WHERE user_id = $1`,
  `UPDATE trip_transfer_legs SET owner_user_id = $2 WHERE owner_user_id = $1`,
];

/**
 * «Завёл аккаунт»: запрос и слияние истории (30.11.2026).
 *
 * Заказчик: «Люди без аккаунта могут завести свой аккаунт. И нам нужно
 * сопоставить эти аккаунты, передать историю нашего виртуального аккаунта
 * в реальный… В случае подтверждения сканируются все походы пользователя
 * и в них виртуальный участник заменяется на реального. У реального таким
 * образом появляется история, причём этот реальный пользователь ранее мог
 * быть виртуальным у нескольких пользователей. Виртуальный друг
 * у пользователя исчезает. Если виртуальный пользователь был ещё
 * и родственником, то родственные связи рушатся, пользователи должны
 * установить новую связь».
 *
 * ## Схема шага
 *
 * 1. Владелец виртуальной записи выбирает настоящий аккаунт — заводится
 *    `virtual_account_claims` и личное сообщение с кнопками «ОК» /
 *    «Не знаю такого» (`message_actions.kind = 'virtual_claim'`).
 * 2. Адресат отвечает. «Не знаю такого» закрывает запрос; «ОК» переносит
 *    историю и **мягко удаляет** виртуальную запись.
 * 3. Записи `users` виртуального не удаляем физически: на неё ссылаются
 *    каталог, дневник и прочие таблицы, которые в этом шаге не
 *    переносятся. `deleted_at` убирает человека из «Контактов», походов
 *    и списков — для человека он исчез.
 *
 * ## Что переносится, а что остаётся
 *
 * Переносится вся походная жизнь: участие (`trip_participants`), раскладка
 * и галочки питания, доли расходов, компенсации, залог, дневник,
 * альманах, роли, снаряжение в походе, ночёвки, трансфер, чек-листы,
 * личные продукты. Везде, где у человека одно место в походе (уникальный
 * ключ «поход + человек»), **побеждает запись настоящего аккаунта**:
 * виртуальная строка-дубль удаляется, а не задваивает вес, день или долю.
 *
 * Не переносится каталог вещей, рецепты, личные фильтры и календарь:
 * виртуальный человек их не заводит (у него нет аккаунта), и в походной
 * истории их нет. Если такие строки всё же найдутся, они остаются
 * у мягко удалённой записи — данные не теряются.
 *
 * ## Родные связи рушатся
 *
 * `family_links`, заявки на объединение семей и членство в них удаляются:
 * «пользователи должны установить новую связь». Автоматически связывать
 * владельца с настоящим аккаунтом нельзя — он подтвердил аккаунт, а не
 * родство.
 */
@Injectable()
export class VirtualClaimService {
  constructor(
    @InjectRepository(VirtualAccountClaim)
    private readonly claims: Repository<VirtualAccountClaim>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Отправить запрос: личное сообщение с кнопками + строка запроса.
   *
   * Диалог ищется/заводится тем же правилом, что у «Бухгалтерии»:
   * пара `direct_a < direct_b`, строки состава чинятся на месте. Событие
   * в переписку здесь не шлём: модуль «людей» не знает о SSE-канале
   * походов, а адресат увидит сообщение при следующем открытии ленты —
   * так же, как любое другое письмо, пришедшее без его участия.
   */
  async createClaim(
    ownerUserId: string,
    virtualUserId: string,
    targetUserId: string,
  ): Promise<VirtualClaimView> {
    const virtual = await this.users.findOne({
      where: { id: virtualUserId, deletedAt: IsNull() },
    });

    if (!virtual || virtual.virtualOwnerUserId !== ownerUserId) {
      throw new NotFoundException('Человек без аккаунта не найден');
    }
    if (!virtual.isVirtual) {
      throw new BadRequestException('У этого человека уже есть аккаунт');
    }
    if (virtualUserId === targetUserId) {
      throw new BadRequestException('Нельзя предложить ту же запись');
    }

    const target = await this.users.findOne({
      where: { id: targetUserId, deletedAt: IsNull() },
    });

    if (!target) throw new NotFoundException('Аккаунт не найден');
    if (target.isVirtual) {
      throw new BadRequestException('Выбрать можно только аккаунт настоящего человека');
    }
    if (targetUserId === ownerUserId) {
      throw new BadRequestException('Нельзя предложить собственный аккаунт');
    }

    const owner = await this.users.findOne({ where: { id: ownerUserId } });
    if (!owner) throw new NotFoundException('Пользователь не найден');

    const pending = await this.claims.findOne({
      where: { virtualUserId, state: 'pending' },
    });

    if (pending) {
      throw new ConflictException('Запрос по этому человеку уже отправлен');
    }

    const body =
      `Пользователь ${owner.displayName} раньше управлял твоим аккаунтом ` +
      'и передаёт управление тебе. ' +
      `Речь о записи «${virtual.displayName}» без аккаунта.`;

    const claim = await this.dataSource.transaction(async (manager) => {
      const conversationId = await this.directConversationOf(
        manager,
        ownerUserId,
        targetUserId,
      );

      const payload = JSON.stringify({
        virtualUserId,
        virtualName: virtual.displayName,
        ownerUserId,
        ownerName: owner.displayName,
      });

      const [action] = (await manager.query(
        `INSERT INTO message_actions ("kind", "target_user_id", "payload", "state")
         VALUES ('virtual_claim', $1, $2::jsonb, 'pending')
         RETURNING "id"`,
        [targetUserId, payload],
      )) as Array<{ id: string }>;

      await manager.query(
        `INSERT INTO messages ("conversation_id", "sender_id", "body", "action_id")
         VALUES ($1, $2, $3, $4)`,
        [conversationId, ownerUserId, body, action.id],
      );

      return manager.save(
        manager.create(VirtualAccountClaim, {
          ownerUserId,
          virtualUserId,
          targetUserId,
          actionId: action.id,
          state: 'pending',
        }),
      );
    });

    return {
      id: claim.id,
      virtualUserId,
      virtualName: virtual.displayName,
      targetUserId,
      targetName: target.displayName,
      state: claim.state,
      createdAt: claim.createdAt.toISOString(),
    };
  }

  /** Исходящие запросы человека: «Запрос отправлен такому-то». */
  async listMine(ownerUserId: string): Promise<VirtualClaimView[]> {
    const rows = (await this.dataSource.query(
      `SELECT c.id,
              c.virtual_user_id AS "virtualUserId",
              v.display_name AS "virtualName",
              c.target_user_id AS "targetUserId",
              t.display_name AS "targetName",
              c.state,
              c.created_at AS "createdAt"
         FROM virtual_account_claims c
         JOIN users v ON v.id = c.virtual_user_id
         JOIN users t ON t.id = c.target_user_id
        WHERE c.owner_user_id = $1
        ORDER BY c.created_at DESC`,
      [ownerUserId],
    )) as Array<VirtualClaimView & { createdAt: Date }>;

    return rows.map((row) => ({
      ...row,
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  }

  /**
   * Запрос по действию-ответу — для `MessageActionsService`.
   *
   * `null` — действие не про передачу аккаунта или строка запроса уже
   * убрана. Ответ тогда обрабатывается как обычный, деньги не двигаются.
   */
  async claimOfAction(
    manager: EntityManager,
    actionId: string,
  ): Promise<VirtualAccountClaim | null> {
    return manager.findOne(VirtualAccountClaim, { where: { actionId } });
  }

  /**
   * «ОК»: перенести историю и убрать виртуальную запись.
   *
   * Работает **в транзакции ответа** на действие: если слияние падает,
   * кнопка не становится подтверждённой, и запрос остаётся ждать ответа.
   * Условие `state = 'pending'` под блокировкой строки — защита от второго
   * «ОК» с другого устройства: второй вызов ничего не переносит.
   */
  async accept(
    manager: EntityManager,
    claimId: string,
    targetUserId: string,
  ): Promise<boolean> {
    const claim = await manager.findOne(VirtualAccountClaim, {
      where: { id: claimId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!claim) throw new NotFoundException('Запрос не найден');
    if (claim.targetUserId !== targetUserId) {
      throw new ConflictException('Запрос адресован другому человеку');
    }
    if (claim.state !== 'pending') return false;

    const virtual = await manager.findOne(User, {
      where: { id: claim.virtualUserId },
    });

    if (!virtual || virtual.deletedAt !== null || !virtual.isVirtual) {
      throw new ConflictException('Запись без аккаунта уже передана или удалена');
    }

    const target = await manager.findOne(User, {
      where: { id: claim.targetUserId },
    });

    if (!target || target.deletedAt !== null || target.isVirtual) {
      throw new ConflictException('Аккаунт больше не может принять историю');
    }

    await this.mergeTripHistory(manager, virtual.id, target.id);

    claim.state = 'accepted';
    claim.decidedAt = new Date();
    await manager.save(claim);

    return true;
  }

  /** «Не знаю такого»: закрыть запрос, ничего не перенося. */
  async decline(manager: EntityManager, claimId: string): Promise<void> {
    const claim = await manager.findOne(VirtualAccountClaim, {
      where: { id: claimId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!claim || claim.state !== 'pending') return;

    claim.state = 'declined';
    claim.decidedAt = new Date();
    await manager.save(claim);
  }

  /**
   * Крестик в «Контактах»: владелец отзывает запрос до ответа адресата.
   *
   * Запрос убирается целиком — и строка, и личное сообщение с кнопками,
   * и действие: сообщение, у которого больше нет кнопок, осталось бы
   * в переписке непонятной строкой, а строка запроса — «ждёт ответа»
   * без действия. Отзыв — не отказ: после него ссылка «Завёл аккаунт»
   * снова доступна, и человек может выбрать другой аккаунт.
   *
   * Повторный отзыв и чужой запрос — 404: для этого владельца запроса
   * уже нет.
   */
  async cancelClaim(ownerUserId: string, claimId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const claim = await manager.findOne(VirtualAccountClaim, {
        where: { id: claimId, ownerUserId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!claim) throw new NotFoundException('Запрос не найден');
      if (claim.state !== 'pending') {
        throw new ConflictException('Запрос уже закрыт ответом');
      }

      if (claim.actionId !== null) {
        await manager.query(
          `DELETE FROM messages WHERE action_id = $1`,
          [claim.actionId],
        );
        await manager.query(
          `DELETE FROM message_actions WHERE id = $1`,
          [claim.actionId],
        );
      }

      await manager.delete(VirtualAccountClaim, { id: claim.id });
    });
  }

  // ─────────────────────────── слияние ───────────────────────────

  private async mergeTripHistory(
    manager: EntityManager,
    virtualId: string,
    targetId: string,
  ): Promise<void> {
    await this.breakFamily(manager, virtualId);
    await this.mergeParticipations(manager, virtualId, targetId);
    await this.mergeRows(manager, virtualId, targetId);

    /**
     * Уведомления виртуального: адресованные ему карточки некому показать,
     * а где он «предмет» — пропадут вместе с ним. Удаляем, а не переносим:
     * у настоящего аккаунта о походах виртуального сложится своя картина
     * при следующем заходе, а старые карточки «Анна идёт» были про другого
     * человека.
     */
    await manager.query(
      `DELETE FROM notifications
        WHERE recipient_user_id = $1 OR subject_user_id = $1`,
      [virtualId],
    );

    await manager.query(
      `DELETE FROM contact_group_members WHERE user_id = $1`,
      [virtualId],
    );
    await manager.query(
      `DELETE FROM contact_exclusions WHERE user_id = $1 OR owner_user_id = $1`,
      [virtualId],
    );
    await manager.query(
      `DELETE FROM trip_membership_requests
        WHERE user_id = $1 OR created_by_user_id = $1`,
      [virtualId],
    );

    /**
     * Запись исчезает из «Контактов», составов и списков — мягко.
     * Физическое удаление запрещено ссылками каталога и дневника, а
     * `trip_participants` уже указывает на настоящий аккаунт.
     */
    await manager.update(
      User,
      { id: virtualId },
      { deletedAt: new Date(), updatedAt: new Date() },
    );
  }

  /**
   * Участие в походах: одна строка на пару «поход + человек».
   *
   * Если настоящий человек уже в составе, виртуальная строка удаляется,
   * а статусы сводятся по силе: `going` сильнее `helping`, `maybe`,
   * `invited` и `declined`. Деньги (`deposit_*`) не суммируем и не
   * переписываем: правила баланса и залога в этом шаге не меняются,
   * побеждает строка настоящего аккаунта.
   */
  private async mergeParticipations(
    manager: EntityManager,
    virtualId: string,
    targetId: string,
  ): Promise<void> {
    const rows = (await manager.query(
      `SELECT $1::uuid AS "virtualId", p.user_id, p.trip_id, p.status,
              p.eats_separately, p.started_at, p.returned_at
         FROM trip_participants p
        WHERE p.user_id IN ($1, $2)`,
      [virtualId, targetId],
    )) as Array<{
      user_id: string;
      trip_id: string;
      status: string;
      eats_separately: boolean;
      started_at: Date | null;
      returned_at: Date | null;
    }>;

    const virtualRows = rows.filter((row) => row.user_id === virtualId);
    const targetRows = new Map(
      rows
        .filter((row) => row.user_id === targetId)
        .map((row) => [String(row.trip_id), row]),
    );

    const strength: Record<string, number> = {
      declined: 0,
      invited: 1,
      maybe: 2,
      helping: 3,
      going: 4,
    };

    for (const row of virtualRows) {
      const existing = targetRows.get(String(row.trip_id));

      if (!existing) {
        await manager.query(
          `UPDATE trip_participants SET user_id = $2, updated_at = now()
            WHERE trip_id = $1 AND user_id = $3`,
          [row.trip_id, targetId, virtualId],
        );
        continue;
      }

      const status =
        (strength[row.status] ?? 0) > (strength[existing.status] ?? 0)
          ? row.status
          : existing.status;

      const startedAt =
        existing.started_at !== null &&
        (row.started_at === null || existing.started_at <= row.started_at)
          ? existing.started_at
          : row.started_at;

      await manager.query(
        `UPDATE trip_participants
            SET status = $2,
                eats_separately = $3,
                started_at = $4,
                returned_at = COALESCE($5, returned_at),
                updated_at = now()
          WHERE trip_id = $1 AND user_id = $6`,
        [
          row.trip_id,
          status,
          Boolean(row.eats_separately || existing.eats_separately),
          startedAt,
          existing.returned_at ?? row.returned_at,
          targetId,
        ],
      );

      await manager.query(
        `DELETE FROM trip_participants WHERE trip_id = $1 AND user_id = $2`,
        [row.trip_id, virtualId],
      );
    }
  }

  private async mergeRows(
    manager: EntityManager,
    virtualId: string,
    targetId: string,
  ): Promise<void> {
    for (const step of CONFLICT_STEPS) {
      await manager.query(step.sql, [virtualId, targetId]);
      if (step.delete) {
        await manager.query(step.delete, [virtualId]);
      }
    }

    for (const sql of MOVE_STEPS) {
      await manager.query(sql, [virtualId, targetId]);
    }
  }

  /**
   * Родственные связи рушатся, но не переносятся.
   *
   * `family_links` — рёбра родства; связь с виртуальной записью была связью
   * с записью, а не с человеком, и после передачи её нужно установить
   * заново (заказчик). Заявки на объединение семей снимаются целиком:
   * подтверждать «семью» с уже не существующей записью нельзя.
   */
  private async breakFamily(
    manager: EntityManager,
    virtualId: string,
  ): Promise<void> {
    await manager.query(
      `DELETE FROM family_links
        WHERE user_a_id = $1 OR user_b_id = $1`,
      [virtualId],
    );
    await manager.query(
      `DELETE FROM family_union_members WHERE user_id = $1`,
      [virtualId],
    );
    await manager.query(
      `DELETE FROM family_unions WHERE initiator_user_id = $1`,
      [virtualId],
    );
  }

  // ─────────────────────────── внутреннее ───────────────────────────

  /** Личный диалог пары — найти или открыть (то же правило, что у денег). */
  private async directConversationOf(
    manager: EntityManager,
    firstUserId: string,
    secondUserId: string,
  ): Promise<string> {
    const [a, b] = [firstUserId, secondUserId].sort();

    const existing = (await manager.query(
      `SELECT "id" FROM "conversations"
        WHERE "kind" = 'direct' AND "direct_a" = $1 AND "direct_b" = $2`,
      [a, b],
    )) as Array<{ id: string }>;

    let conversationId = existing[0]?.id;

    if (conversationId === undefined) {
      const created = (await manager.query(
        `INSERT INTO "conversations" ("kind", "direct_a", "direct_b")
         VALUES ('direct', $1, $2) RETURNING "id"`,
        [a, b],
      )) as Array<{ id: string }>;
      conversationId = created[0].id;
    }

    for (const memberId of [a, b]) {
      await manager.query(
        `INSERT INTO "conversation_members" ("conversation_id", "user_id")
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [conversationId, memberId],
      );
    }

    return conversationId;
  }
}

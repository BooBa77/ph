import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { DishGroupDto, DishGroupListDto } from './dto/dish-group.dto';
import {
  DISH_TEMPLATE_CODES,
  DISH_TEMPLATE_NAMES,
  DISH_TEMPLATE_SORT,
  FIRST_PERSONAL_GROUP_SORT,
  LAST_PERSONAL_GROUP_SORT,
  type DishTemplateCode,
} from './meal.types';

/**
 * Стартовый рецепт: выдаётся один раз новому человеку при первом открытии
 * книги. После создания это обычные личные блюда — их можно править,
 * переносить и удалять, и удалённые не воскресают.
 */
interface StarterRecipe {
  title: string;
  note: string;
  templateCode: DishTemplateCode;
  ingredients: Array<{
    productName: string;
    amount: number;
  }>;
}

/**
 * Три стартовых рецепта (решение заказчика 14.12.2026).
 *
 * Продукты ищутся **по названию**: справочник общесистемный, id в разных
 * базах разные, а названия — часть данных. Нет продукта — ингредиент
 * пропускается, рецепт всё равно создаётся: пустая каша лучше, чем
 * отсутствующая книга.
 */
const STARTER_RECIPES: StarterRecipe[] = [
  {
    title: 'Гречка с тушёнкой',
    templateCode: 'porridge',
    note:
      'Каша хороша на завтрак, так зарядит калориями на всё восхождение ' +
      'и готовить её лучше начать с вечера — залейте холодной водой крупу ' +
      'и сушёнку на ночь, а утром останется просто довести до кипения ' +
      'и спустить тушёнку, что сэкономит газа и полчаса драгоценного ' +
      'утреннего времени',
    ingredients: [
      { productName: 'Гречка', amount: 90 },
      { productName: 'Тушёнка', amount: 0.3 },
      { productName: 'Сушёный лук', amount: 5 },
      { productName: 'Соль', amount: 4 },
    ],
  },
  {
    title: 'Салат с кириешками и фасолью',
    templateCode: 'salad',
    note: 'Кириешки добавляйте в последний момент, чтобы не размокли. Фасоль уже с солью',
    ingredients: [
      { productName: 'Кириешки', amount: 0.5 },
      { productName: 'Фасоль консервированная', amount: 0.4 },
      { productName: 'Лук', amount: 25 },
      { productName: 'Майонез', amount: 20 },
    ],
  },
  {
    title: 'Компот из сухофруктов',
    templateCode: 'drink',
    note:
      'Залить сухофрукты холодной водой с вечера — утром только довести ' +
      'до кипения и снять, после добавить сахар, чтобы не пересластить',
    ingredients: [
      { productName: 'Сухофрукты', amount: 30 },
      { productName: 'Сахар', amount: 15 },
    ],
  },
];

/** Строка группы из базы: ровно то, что нужно ответу и проверкам. */
interface GroupRow {
  id: number;
  name: string;
  templateCode: DishTemplateCode | null;
  sortOrder: number;
  isSystem: boolean;
  dishCount: number;
}

/**
 * Кулинарная книга: группы и их инициализация (14.12.2026).
 *
 * Отдельный сервис, а не часть `MealsService`: у книги своя забота —
 * «у человека есть пять системных групп и одна отметка о стартовых»,
 * и она не должна тонуть в подсчёте граммов и публикации. `MealsService`
 * пользуется книгой, обратной зависимости нет.
 *
 * ## Инициализация
 *
 * `ensureBook` — единственное место, где создаются группы. Два состояния:
 *
 * - **строки `dish_book_state` нет** — новый человек: в одной транзакции
 *   создаются недостающие системные группы, три стартовых рецепта и сама
 *   отметка;
 * - **строка есть** — книга уже жила: досоздаются только недостающие
 *   системные группы. Личные группы и рецепты, которые человек удалил,
 *   не восстанавливаются. Иначе «удалил» означало бы «удалил до
 *   следующего открытия».
 *
 * Частичный уникальный индекс `(owner_user_id, template_code)` не даёт
 * `ON CONFLICT` по имени индекса, поэтому гонки закрыты транзакционной
 * блокировкой `pg_advisory_xact_lock(hashtext(user_id))`: две параллельные
 * первые загрузки одного человека выстраиваются в очередь, и вторая видит
 * уже созданную отметку.
 */
@Injectable()
export class DishBookService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Убедиться, что книга инициализирована, и вернуть id «Прочего».
   *
   * «Прочее» — группа по умолчанию и приёмник при удалении личной группы.
   * Возвращается всегда: без неё некуда положить блюдо и некуда переносить.
   */
  async ensureBook(userId: string): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockUser(manager, userId);

      const state: unknown[] = await manager.query(
        `SELECT 1 FROM dish_book_state WHERE user_id = $1`,
        [userId],
      );

      const rows: Array<{ id: number; templateCode: DishTemplateCode | null }> =
        await manager.query(
          `SELECT id, template_code AS "templateCode"
             FROM dish_groups
            WHERE owner_user_id = $1`,
          [userId],
        );

      const byCode = new Map<DishTemplateCode, number>();
      for (const row of rows) {
        if (row.templateCode !== null) {
          byCode.set(row.templateCode, Number(row.id));
        }
      }

      for (const code of DISH_TEMPLATE_CODES) {
        if (byCode.has(code)) continue;

        const inserted: Array<{ id: number }> = await manager.query(
          `INSERT INTO dish_groups (owner_user_id, template_code, name, sort_order)
           VALUES ($1, $2, $3, $4)
           RETURNING id`,
          [userId, code, DISH_TEMPLATE_NAMES[code], DISH_TEMPLATE_SORT[code]],
        );
        byCode.set(code, Number(inserted[0].id));
      }

      // Стартовые — только первой книге. Отметка уже стоит? Значит, человек
      // (или миграция) книгу инициализировал, и удалённое не воскресает.
      if (state.length === 0) {
        await this.grantStarters(manager, userId, byCode);
        await manager.query(
          `INSERT INTO dish_book_state (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId],
        );
      }

      const otherGroupId = byCode.get('other');
      if (otherGroupId === undefined) {
        // Сюда попасть нельзя: цикл выше создаёт все коды. Но лучше явная
        // ошибка, чем молчаливое блюдо с group_id = undefined.
        throw new Error('В книге не оказалось группы «Прочее»');
      }

      return otherGroupId;
    });
  }

  /** Группы книги в порядке отображения и id «Прочего». */
  async listGroups(userId: string): Promise<DishGroupListDto> {
    await this.ensureBook(userId);

    return this.buildList(userId);
  }

  /** Новая личная группа: имя уникально у владельца без учёта регистра. */
  async createGroup(userId: string, rawName: string): Promise<DishGroupListDto> {
    const name = this.normalizeName(rawName);
    await this.ensureBook(userId);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUser(manager, userId);

      await this.assertNameFree(manager, userId, name);

      const maxRows: Array<{ max: number }> = await manager.query(
        `SELECT COALESCE(MAX(sort_order), $2) AS max
           FROM dish_groups
          WHERE owner_user_id = $1 AND template_code IS NULL`,
        [userId, FIRST_PERSONAL_GROUP_SORT - 1],
      );
      const sortOrder = Number(maxRows[0].max) + 1;

      if (sortOrder > LAST_PERSONAL_GROUP_SORT) {
        throw new ConflictException(
          'В книге нет места для новой группы — удали лишнюю',
        );
      }

      await manager.query(
        `INSERT INTO dish_groups (owner_user_id, template_code, name, sort_order)
         VALUES ($1, NULL, $2, $3)`,
        [userId, name, sortOrder],
      );
    });

    return this.buildList(userId);
  }

  /** Переименовать личную группу. Системную — 409. */
  async renameGroup(
    userId: string,
    groupId: number,
    rawName: string,
  ): Promise<DishGroupListDto> {
    const name = this.normalizeName(rawName);
    await this.ensureBook(userId);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUser(manager, userId);

      const group = await this.findOwnedGroup(manager, userId, groupId);
      if (group.templateCode !== null) {
        throw new ConflictException('Системную группу переименовать нельзя');
      }

      await this.assertNameFree(manager, userId, name, groupId);

      await manager.query(`UPDATE dish_groups SET name = $2 WHERE id = $1`, [
        groupId,
        name,
      ]);
    });

    return this.buildList(userId);
  }

  /**
   * Удалить личную группу, перенеся блюда в «Прочее».
   *
   * «Прочее» — приёмник, потому что блюдо не может остаться без группы
   * (FK NOT NULL), а спрашивать «куда перенести» на каждое удаление —
   * лишний шаг. Блюда не удаляются: это рецепты человека, а не мусор.
   */
  async deleteGroup(userId: string, groupId: number): Promise<void> {
    await this.ensureBook(userId);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUser(manager, userId);

      const group = await this.findOwnedGroup(manager, userId, groupId);
      if (group.templateCode !== null) {
        throw new ConflictException('Системную группу удалить нельзя');
      }

      const other = await this.findSystemGroup(manager, userId, 'other');

      await manager.query(
        `UPDATE dishes SET group_id = $2 WHERE group_id = $1`,
        [groupId, other.id],
      );
      await manager.query(`DELETE FROM dish_groups WHERE id = $1`, [groupId]);
    });
  }

  /**
   * Переставить личную группу на соседнюю: обмен `sort_order`.
   *
   * Границы 4..`LAST_PERSONAL_GROUP_SORT` заданы константами: выше
   * «Напитков» и ниже «Прочего» личных групп нет, и перестановка там
   * ничего не меняет. На краю списка — тихий no-op, а не 409: кнопка
   * «вверх» у первой группы просто не должна двигать, и это не ошибка.
   */
  async moveGroup(
    userId: string,
    groupId: number,
    direction: 'up' | 'down',
  ): Promise<DishGroupListDto> {
    await this.ensureBook(userId);

    await this.dataSource.transaction(async (manager) => {
      await this.lockUser(manager, userId);

      const group = await this.findOwnedGroup(manager, userId, groupId);
      if (group.templateCode !== null) {
        throw new ConflictException('Системные группы переставлять нельзя');
      }

      const sortOrder = Number(group.sortOrder);
      if (direction === 'up' && sortOrder <= FIRST_PERSONAL_GROUP_SORT) return;
      if (direction === 'down' && sortOrder >= LAST_PERSONAL_GROUP_SORT) return;

      const neighbors: Array<{ id: number; sortOrder: number }> =
        await manager.query(
          direction === 'up'
            ? `SELECT id, sort_order AS "sortOrder"
                 FROM dish_groups
                WHERE owner_user_id = $1
                  AND template_code IS NULL
                  AND sort_order < $2
                ORDER BY sort_order DESC, id DESC
                LIMIT 1`
            : `SELECT id, sort_order AS "sortOrder"
                 FROM dish_groups
                WHERE owner_user_id = $1
                  AND template_code IS NULL
                  AND sort_order > $2
                ORDER BY sort_order ASC, id ASC
                LIMIT 1`,
          [userId, sortOrder],
        );

      const neighbor = neighbors[0];
      if (!neighbor) return;

      await manager.query(`UPDATE dish_groups SET sort_order = $2 WHERE id = $1`, [
        groupId,
        neighbor.sortOrder,
      ]);
      await manager.query(`UPDATE dish_groups SET sort_order = $2 WHERE id = $1`, [
        neighbor.id,
        sortOrder,
      ]);
    });

    return this.buildList(userId);
  }

  // ───────────────────────── внутреннее ─────────────────────────

  /** Транзакционная блокировка на пользователя: гонки ensure и правок. */
  private async lockUser(manager: EntityManager, userId: string): Promise<void> {
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [userId]);
  }

  /** Группа владельца или 404: чужая группа книги не существует. */
  private async findOwnedGroup(
    manager: EntityManager,
    userId: string,
    groupId: number,
  ): Promise<GroupRow> {
    const rows: GroupRow[] = await manager.query(
      `SELECT id,
              name,
              template_code AS "templateCode",
              sort_order AS "sortOrder",
              (template_code IS NOT NULL) AS "isSystem",
              0 AS "dishCount"
         FROM dish_groups
        WHERE id = $1 AND owner_user_id = $2`,
      [groupId, userId],
    );

    if (!rows[0]) throw new NotFoundException('Группа не найдена');

    return rows[0];
  }

  /** Системная группа известного кода: после `ensureBook` она есть. */
  private async findSystemGroup(
    manager: EntityManager,
    userId: string,
    code: DishTemplateCode,
  ): Promise<{ id: number }> {
    const rows: Array<{ id: number }> = await manager.query(
      `SELECT id FROM dish_groups
        WHERE owner_user_id = $1 AND template_code = $2`,
      [userId, code],
    );

    if (!rows[0]) throw new NotFoundException('Системная группа не найдена');

    return rows[0];
  }

  /** Имя свободно у владельца (без учёта регистра), иначе 409. */
  private async assertNameFree(
    manager: EntityManager,
    userId: string,
    name: string,
    exceptGroupId?: number,
  ): Promise<void> {
    const rows: Array<{ id: number }> = await manager.query(
      `SELECT id FROM dish_groups
        WHERE owner_user_id = $1
          AND lower(btrim(name)) = lower($2)
          AND ($3::int IS NULL OR id <> $3::int)`,
      [userId, name, exceptGroupId ?? null],
    );

    if (rows.length > 0) {
      throw new ConflictException('Группа с таким названием уже есть');
    }
  }

  /** Имя личной группы: trim, 1..100 символов. */
  private normalizeName(rawName: string): string {
    const name = (rawName ?? '').trim();

    if (name.length === 0) {
      throw new BadRequestException('Название группы не может быть пустым');
    }
    if (name.length > 100) {
      throw new BadRequestException(
        'Название группы не должно превышать 100 символов',
      );
    }

    return name;
  }

  /** Список групп с числом блюд и id «Прочего» — без `ensure`. */
  private async buildList(userId: string): Promise<DishGroupListDto> {
    const rows: GroupRow[] = await this.dataSource.query(
      `SELECT g.id,
              g.name,
              g.template_code AS "templateCode",
              g.sort_order AS "sortOrder",
              (g.template_code IS NOT NULL) AS "isSystem",
              count(d.id)::int AS "dishCount"
         FROM dish_groups g
         LEFT JOIN dishes d ON d.group_id = g.id
        WHERE g.owner_user_id = $1
        GROUP BY g.id
        ORDER BY (g.template_code = 'other') ASC, g.sort_order ASC, g.id ASC`,
      [userId],
    );

    const other = rows.find((row) => row.templateCode === 'other');
    if (!other) throw new NotFoundException('Группа «Прочее» не найдена');

    return {
      groups: rows.map((row) => DishGroupDto.from(row)),
      defaultGroupId: Number(other.id),
    };
  }

  /**
   * Три стартовых рецепта первой книге.
   *
   * Продукты читаются одним запросом по именам и только активные: стартовый
   * рецепт не должен тянуть в новую книгу архивный продукт. Нет продукта —
   * ингредиент пропускается, рецепт создаётся.
   */
  private async grantStarters(
    manager: EntityManager,
    userId: string,
    byCode: Map<DishTemplateCode, number>,
  ): Promise<void> {
    const names = [
      ...new Set(
        STARTER_RECIPES.flatMap((recipe) =>
          recipe.ingredients.map((ingredient) => ingredient.productName),
        ),
      ),
    ];

    const products: Array<{ id: number; name: string; isMeat: boolean }> =
      await manager.query(
        `SELECT id, name, is_meat AS "isMeat" FROM products
          WHERE name = ANY($1::text[]) AND is_active = true`,
        [names],
      );
    const productByName = new Map(
      products.map((product) => [
        product.name,
        { id: Number(product.id), isMeat: product.isMeat },
      ]),
    );

    for (const recipe of STARTER_RECIPES) {
      const groupId = byCode.get(recipe.templateCode);
      if (groupId === undefined) continue;

      const inserted: Array<{ id: string }> = await manager.query(
        `INSERT INTO dishes (owner_user_id, group_id, title, note)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [userId, groupId, recipe.title, recipe.note],
      );
      const dishId = inserted[0].id;

      for (const ingredient of recipe.ingredients) {
        const product = productByName.get(ingredient.productName);
        if (product === undefined) continue;

        await manager.query(
          `INSERT INTO dish_ingredients (dish_id, product_id, amount, is_meat)
           VALUES ($1, $2, $3, $4)`,
          // Мясность стартового рецепта — из справочника, как и у любого
          // другого: отдельного флага у строки больше нет.
          [dishId, product.id, ingredient.amount, product.isMeat],
        );
      }
    }
  }
}

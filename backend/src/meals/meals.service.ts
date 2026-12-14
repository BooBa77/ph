import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';

import { isAdminUser } from '../calendar/admin';
import { DishBookService } from './dish-book.service';
import {
  AddIngredientDto,
  CreateDishDto,
  DishDto,
  DishIngredientDto,
  DishListDto,
  ProductDto,
  ProductListDto,
  UpdateDishDto,
  UpdateIngredientDto,
} from './dto/meal.dto';
import {
  DishSearchItemDto,
  DishSearchListDto,
  DishSearchQueryDto,
} from './dto/dish-search.dto';
import {
  AdminProductDto,
  AdminProductListDto,
  CreateAdminProductDto,
  UpdateAdminProductDto,
} from './dto/product-admin.dto';
import {
  PublicDishGroupDto,
  UserPublicDishesDto,
} from './dto/public-dishes.dto';
import { DishGroup } from './entities/dish-group.entity';
import { DishIngredient } from './entities/dish-ingredient.entity';
import { Dish } from './entities/dish.entity';
import { Product } from './entities/product.entity';
import {
  DISH_TEMPLATE_CODES,
  PUBLISHABLE_GROUP_CODES,
  isPublishableGroupCode,
  type DishTemplateCode,
  type ProductCategory,
  type ProductUnit,
} from './meal.types';

/** Сколько продуктов отдавать на один поиск. */
const PRODUCT_SEARCH_LIMIT = 30;

/** Сколько продуктов отдаёт админка без строки поиска. */
const ADMIN_PRODUCT_LIMIT = 500;

/** По умолчанию и максимум для поиска блюд. */
const SEARCH_LIMIT_DEFAULT = 20;
const SEARCH_LIMIT_MAX = 50;

/**
 * Питание: справочник продуктов и кулинарная книга.
 *
 * Две половины с разными правами:
 *
 * - **продукты** — общий справочник. Приложение их читает и, с 14.12.2026,
 *   правит только админ (`/products/admin`): «пользователь заводит свою
 *   гречку» сломал бы раскладку, потому что веса разошлись бы;
 * - **блюда** — личные: у каждого своя книга. Чужое **неопубликованное**
 *   блюдо отвечает 404, как чужой шаблон чек-листа. С 14.12.2026
 *   опубликованное видно в поиске и публичном профиле, копируется и
 *   оценивается, а личное остаётся личным.
 *
 * Группы книги и её инициализация — в `DishBookService`: у книги своя
 * забота, и она не должна тонуть в подсчёте граммов.
 *
 * Вес считается на бэкенде (`totalGrams`): та же формула понадобится
 * раскладке (Ф7), и две копии однажды разошлись бы.
 */
@Injectable()
export class MealsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly book: DishBookService,
  ) {}

  // ───────────────────────── продукты ─────────────────────────

  /**
   * Поиск по справочнику: подстрока названия, не больше 30 строк.
   *
   * Пустая строка — пустой список, а не «все продукты»: справочник
   * не листают целиком, его ищут по названию. `%` и `_` экранируются,
   * иначе «%» пользователя превратился бы в «найди всё».
   *
   * **Архивные не предлагаются** (14.12.2026): продукт в архиве остаётся
   * в старых рецептах и считается, но выбрать его заново нельзя.
   */
  async searchProducts(search: string | undefined): Promise<ProductListDto> {
    const text = search?.trim();
    if (!text) return { products: [] };

    const products = await this.dataSource.manager
      .createQueryBuilder(Product, 'product')
      .where('product.name ILIKE :search', { search: `%${escapeLike(text)}%` })
      .andWhere('product.is_active = true')
      .orderBy('product.name', 'ASC')
      .take(PRODUCT_SEARCH_LIMIT)
      .getMany();

    return { products: products.map((product) => ProductDto.from(product)) };
  }

  /**
   * Все продукты для админки, включая архивные.
   *
   * `isUsed` — стоит ли продукт хоть в одном рецепте. По нему админка
   * блокирует смену единицы: единица уже разошлась по составу, и менять
   * её — значит пересчитать старые рецепты в другие граммы.
   */
  async listProductsAdmin(
    adminUserId: string,
    search?: string,
  ): Promise<AdminProductListDto> {
    this.assertAdmin(adminUserId);

    const text = search?.trim();
    const params: unknown[] = [];
    let where = '';
    if (text) {
      params.push(`%${escapeLike(text)}%`);
      where = 'WHERE p.name ILIKE $1';
    }

    const rows: Array<{
      id: number;
      name: string;
      unit: ProductUnit;
      weightPerUnitGrams: number;
      isActive: boolean;
      isMeat: boolean;
      category: ProductCategory;
      isUsed: boolean;
    }> = await this.dataSource.query(
      `SELECT p.id,
              p.name,
              p.unit,
              p.weight_per_unit_grams AS "weightPerUnitGrams",
              p.is_active AS "isActive",
              p.is_meat AS "isMeat",
              p.category,
              EXISTS (
                SELECT 1 FROM dish_ingredients di WHERE di.product_id = p.id
              ) AS "isUsed"
         FROM products p
         ${where}
        ORDER BY p.name ASC
        LIMIT ${ADMIN_PRODUCT_LIMIT}`,
      params,
    );

    return {
      products: rows.map((row) =>
        AdminProductDto.fromAdmin(row, Boolean(row.isUsed)),
      ),
    };
  }

  /** Новый продукт справочника. Физического удаления нет — только архив. */
  async createProductAdmin(
    adminUserId: string,
    dto: CreateAdminProductDto,
  ): Promise<AdminProductDto> {    this.assertAdmin(adminUserId);

    const name = dto.name.trim();
    if (name.length === 0) {
      throw new BadRequestException('Название продукта не может быть пустым');
    }

    const duplicate: Array<{ id: number }> = await this.dataSource.query(
      `SELECT id FROM products WHERE lower(btrim(name)) = lower($1)`,
      [name],
    );
    if (duplicate.length > 0) {
      throw new ConflictException('Продукт с таким названием уже есть');
    }

    const inserted: Array<{
      id: number;
      name: string;
      unit: ProductUnit;
      weightPerUnitGrams: number;
      isActive: boolean;
      isMeat: boolean;
      category: ProductCategory;
    }> = await this.dataSource.query(
      `INSERT INTO products (name, unit, weight_per_unit_grams, is_meat, category)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, unit,
                 weight_per_unit_grams AS "weightPerUnitGrams",
                 is_active AS "isActive",
                 is_meat AS "isMeat",
                 category`,
      [
        name,
        dto.unit,
        dto.weightPerUnitGrams,
        dto.isMeat ?? false,
        dto.category ?? 'other',
      ],
    );

    return AdminProductDto.fromAdmin(inserted[0], false);
  }

  /**
   * Правка продукта: имя, вес, архив и — пока продукт нигде не стоит —
   * единица.
   *
   * Единицу менять у используемого продукта нельзя: рецепт хранит
   * количество в единицах продукта, и «2 банки» после смены на граммы
   * стали бы «2 граммами», а не 680. Вес меняется всегда: он и есть
   * коэффициент пересчёта.
   */
  async updateProductAdmin(
    adminUserId: string,
    id: number,
    dto: UpdateAdminProductDto,
  ): Promise<AdminProductDto> {
    this.assertAdmin(adminUserId);

    const manager = this.dataSource.manager;
    const product = await manager.findOne(Product, { where: { id } });
    if (!product) throw new NotFoundException('Продукт не найден');

    const isUsed = (await manager.count(DishIngredient, {
      where: { productId: product.id },
    })) > 0;

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (name.length === 0) {
        throw new BadRequestException('Название продукта не может быть пустым');
      }

      const duplicate: Array<{ id: number }> = await this.dataSource.query(
        `SELECT id FROM products
          WHERE lower(btrim(name)) = lower($1) AND id <> $2`,
        [name, product.id],
      );
      if (duplicate.length > 0) {
        throw new ConflictException('Продукт с таким названием уже есть');
      }

      product.name = name;
    }

    if (dto.unit !== undefined) {
      if (dto.unit !== product.unit && isUsed) {
        throw new BadRequestException(
          'Единицу нельзя менять: продукт уже используется в рецептах',
        );
      }
      product.unit = dto.unit;
    }

    if (dto.weightPerUnitGrams !== undefined) {
      product.weightPerUnitGrams = dto.weightPerUnitGrams;
    }
    if (dto.isActive !== undefined) product.isActive = dto.isActive;
    if (dto.isMeat !== undefined) product.isMeat = dto.isMeat;
    if (dto.category !== undefined) product.category = dto.category;

    const saved = await manager.save(product);

    // Строки состава держим в ногу со справочником: мясность читается
    // у продукта, но копия в `dish_ingredients` не должна врать. Прошлые
    // походы не меняются — у них свой снимок `trip_meal_dish_ingredients`.
    if (dto.isMeat !== undefined) {
      await manager.query(
        `UPDATE dish_ingredients
            SET is_meat = $2
          WHERE product_id = $1`,
        [product.id, product.isMeat],
      );
    }

    return AdminProductDto.fromAdmin(saved, isUsed);
  }

  // ───────────────────────── блюда ─────────────────────────

  /** Мои блюда с составом, весом и группами книги. */
  async listDishes(userId: string): Promise<DishListDto> {
    const manager = this.dataSource.manager;
    const book = await this.book.listGroups(userId);

    const dishes = await manager.find(Dish, {
      where: { ownerUserId: userId },
      order: { id: 'ASC' },
    });

    return {
      dishes: await this.withIngredients(manager, dishes, userId),
      groups: book.groups,
      defaultGroupId: book.defaultGroupId,
    };
  }

  /** Новое блюдо. Состав добавляется отдельно: пустое блюдо — норма. */
  async createDish(userId: string, dto: CreateDishDto): Promise<DishDto> {
    const title = dto.title.trim();
    if (title.length === 0) {
      throw new BadRequestException('У блюда должно быть название');
    }

    const manager = this.dataSource.manager;
    const defaultGroupId = await this.book.ensureBook(userId);
    const groupId =
      dto.groupId === undefined
        ? defaultGroupId
        : (await this.findOwnedGroup(manager, userId, dto.groupId)).id;

    const saved = await manager.save(
      manager.create(Dish, { ownerUserId: userId, title, note: null, groupId }),
    );

    return DishDto.from(saved, [], userId);
  }

  /**
   * Переименовать блюдо, изменить заметку, группу или публикацию.
   *
   * **Публикация** возможна только в четырёх системных группах и только
   * у блюда с составом: пустой рецепт в поиске — это «Каша» без каши.
   * При переносе опубликованного блюда в «Прочее» или личную группу
   * публикация снимается **молча**: человек не просил снимать, он просил
   * перенести, и 400 на перенос был бы обманом. Явный `isPublished: true`
   * в неподходящей группе — уже 400 с объяснением.
   */
  async updateDish(
    userId: string,
    id: number,
    dto: UpdateDishDto,
  ): Promise<DishDto> {
    const manager = this.dataSource.manager;
    const dish = await this.findOwnedDish(manager, userId, id);

    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (title.length === 0) {
        throw new BadRequestException('У блюда должно быть название');
      }
      dish.title = title;
    }

    if (dto.note !== undefined) dish.note = dto.note?.trim() || null;

    const targetGroup =
      dto.groupId === undefined
        ? dish.group
        : await this.findOwnedGroup(manager, userId, dto.groupId);

    const publishable = isPublishableGroupCode(targetGroup.templateCode);

    if (dto.isPublished === true) {
      if (!publishable) {
        throw new BadRequestException(
          'Опубликовать можно только в группах «Каши», «Супы», «Салаты» или «Напитки»',
        );
      }
      if ((await manager.count(DishIngredient, { where: { dishId: dish.id } })) === 0) {
        throw new BadRequestException(
          'Нельзя опубликовать блюдо без ингредиентов',
        );
      }
      dish.isPublished = true;
      dish.publishedAt = new Date();
    } else if (dto.isPublished === false) {
      dish.isPublished = false;
      dish.publishedAt = null;
    } else if (dish.isPublished && !publishable) {
      // Перенос опубликованного в «Прочее»/личную группу снимает публикацию.
      dish.isPublished = false;
      dish.publishedAt = null;
    }

    dish.groupId = targetGroup.id;

    // `manager.update`, а не `save`: у блюда загружена связь `group`, и
    // `save` с relation перезаписал бы `group_id` старым значением из
    // объекта связи. Обновление перечисляет ровно те колонки, которые
    // меняются, и связь в него не попадает.
    await manager.update(
      Dish,
      { id: dish.id },
      {
        title: dish.title,
        note: dish.note,
        groupId: dish.groupId,
        isPublished: dish.isPublished,
        publishedAt: dish.publishedAt,
      },
    );

    const saved = await this.findOwnedDish(manager, userId, id);

    return (await this.withIngredients(manager, [saved], userId))[0];
  }

  /** Удалить блюдо вместе с составом (каскад в базе). Снимки в походах — SET NULL. */
  async deleteDish(userId: string, id: number): Promise<void> {
    const manager = this.dataSource.manager;
    const dish = await this.findOwnedDish(manager, userId, id);

    await manager.delete(Dish, { id: dish.id });
  }

  /**
   * Добавить продукт в состав блюда.
   *
   * Архивный продукт — 400 с понятным текстом: он остался в старых
   * рецептах, но в новый его не берут. Повтор продукта — 409: две строки
   * с одним продуктом означали бы два количества одного и того же,
   * и вес блюда считался бы дважды.
   */
  async addIngredient(
    userId: string,
    dishId: number,
    dto: AddIngredientDto,
  ): Promise<DishIngredientDto> {
    const manager = this.dataSource.manager;
    const dish = await this.findOwnedDish(manager, userId, dishId);

    const product = await manager.findOne(Product, {
      where: { id: dto.productId },
    });
    if (!product) {
      throw new BadRequestException(
        'Такого продукта нет в справочнике — выбери из подсказок',
      );
    }
    if (!product.isActive) {
      throw new BadRequestException('Продукт в архиве — выбери другой');
    }

    const existing = await manager.findOne(DishIngredient, {
      where: { dishId: dish.id, productId: product.id },
    });
    if (existing) {
      throw new ConflictException(
        'Этот продукт уже есть в блюде — измени количество',
      );
    }

    const saved = await manager.save(
      manager.create(DishIngredient, {
        dishId: dish.id,
        productId: product.id,
        amount: dto.amount,
        // Мясность — у продукта (14.12.2026): чекбокса в рецепте больше нет.
        isMeat: product.isMeat,
      }),
    );

    return DishIngredientDto.from({ ...saved, product });
  }

  /**
   * Изменить количество продукта в блюде.
   *
   * Продукт здесь не меняется — только количество, поэтому подменить его
   * на архивный нельзя. Архивный, который уже стоит, продолжает считаться:
   * старый рецепт не должен похудеть от архивации.
   *
   * Мясной флаг — тоже не настройка строки: он приходит от продукта.
   * Строка лишь выравнивается по справочнику, если продукт успели
   * переклассифицировать.
   */
  async updateIngredient(
    userId: string,
    ingredientId: number,
    dto: UpdateIngredientDto,
  ): Promise<DishIngredientDto> {
    const manager = this.dataSource.manager;
    const ingredient = await this.findOwnedIngredient(
      manager,
      userId,
      ingredientId,
    );

    ingredient.amount = dto.amount;
    ingredient.isMeat = ingredient.product.isMeat;

    return DishIngredientDto.from(await manager.save(ingredient));
  }

  /** Убрать продукт из блюда. */
  async deleteIngredient(userId: string, ingredientId: number): Promise<void> {
    const manager = this.dataSource.manager;
    const ingredient = await this.findOwnedIngredient(
      manager,
      userId,
      ingredientId,
    );

    await manager.delete(DishIngredient, { id: ingredient.id });
  }

  /**
   * Взять копию чужого опубликованного блюда.
   *
   * Копий сколько угодно, но **рейтинг считает людей, а не копии**:
   * `downloaded_by` источника пополняется один раз на смотрящего.
   *
   * Копия не опубликована и не наследует рейтинг: это личный рецепт,
   * который человек теперь ведёт сам. Группа — системная группа того же
   * кода у автора копии: рецепт остаётся там же, где был у источника
   * («суп» у всех суп), а не падает в «Прочее».
   */
  async copyDish(userId: string, id: number): Promise<DishDto> {
    const manager = this.dataSource.manager;

    const source = await manager.findOne(Dish, {
      where: { id: String(id) },
      relations: { group: true },
    });
    if (!source || !source.isPublished) {
      throw new NotFoundException('Блюдо не найдено');
    }
    if (source.ownerUserId === userId) {
      throw new BadRequestException('Своё блюдо копировать нельзя');
    }

    const defaultGroupId = await this.book.ensureBook(userId);
    const targetGroup =
      source.group?.templateCode == null
        ? null
        : await manager.findOne(DishGroup, {
            where: {
              ownerUserId: userId,
              templateCode: source.group.templateCode,
            },
          });
    const groupId = targetGroup?.id ?? defaultGroupId;

    const newDishId = await this.dataSource.transaction(async (m) => {
      const inserted: Array<{ id: string }> = await m.query(
        `INSERT INTO dishes (owner_user_id, group_id, title, note)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [userId, groupId, source.title, source.note],
      );
      const dishId = inserted[0].id;

      await m.query(
        `INSERT INTO dish_ingredients (dish_id, product_id, amount, is_meat)
         SELECT $1, di.product_id, di.amount, p.is_meat
           FROM dish_ingredients di
           JOIN products p ON p.id = di.product_id
          WHERE di.dish_id = $2`,
        [dishId, source.id],
      );

      // Один человек — один плюс к рейтингу, сколько бы копий он ни взял.
      await m.query(
        `UPDATE dishes
            SET downloaded_by = array_append(downloaded_by, $2::uuid)
          WHERE id = $1
            AND NOT ($2::uuid = ANY(downloaded_by))`,
        [source.id, userId],
      );

      return String(dishId);
    });

    const saved = await manager.findOne(Dish, { where: { id: newDishId } });
    if (!saved) throw new NotFoundException('Копия не найдена');

    return (await this.withIngredients(manager, [saved], userId))[0];
  }

  /**
   * Поставить или снять дизлайк.
   *
   * Дизлайк ничего не скрывает: он только уменьшает рейтинг. Своё блюдо
   * оценивать нельзя — это была бы оценка самого себя. Неопубликованное
   * чужое блюдо не существует (404), как и в остальных ручках.
   */
  async setDislike(
    userId: string,
    id: number,
    disliked: boolean,
  ): Promise<{ rating: number; isDisliked: boolean }> {
    const manager = this.dataSource.manager;

    const dish = await manager.findOne(Dish, { where: { id: String(id) } });
    if (!dish) throw new NotFoundException('Блюдо не найдено');

    if (dish.ownerUserId === userId) {
      throw new BadRequestException('Нельзя оценивать своё блюдо');
    }
    if (!dish.isPublished) throw new NotFoundException('Блюдо не найдено');

    if (disliked) {
      await manager.query(
        `UPDATE dishes
            SET disliked_by = array_append(disliked_by, $2::uuid)
          WHERE id = $1
            AND NOT ($2::uuid = ANY(disliked_by))`,
        [dish.id, userId],
      );
    } else {
      await manager.query(
        `UPDATE dishes
            SET disliked_by = array_remove(disliked_by, $2::uuid)
          WHERE id = $1`,
        [dish.id, userId],
      );
    }

    const rows: Array<{ downloadedBy: string[]; dislikedBy: string[] }> =
      await manager.query(
        `SELECT downloaded_by AS "downloadedBy", disliked_by AS "dislikedBy"
           FROM dishes WHERE id = $1`,
        [dish.id],
      );

    const downloadedBy = rows[0]?.downloadedBy ?? [];
    const dislikedBy = rows[0]?.dislikedBy ?? [];

    return {
      rating: downloadedBy.length - dislikedBy.length,
      isDisliked: dislikedBy.includes(userId),
    };
  }

  /**
   * Поиск по опубликованным чужим блюдам.
   *
   * Только опубликованное, только чужие и только живые настоящие авторы.
   * Группа фильтруется по `template_code` группы **автора**: у каждого
   * своя строка `dish_groups`, и id групп у людей разные.
   *
   * `include` — ИЛИ внутри списка (есть хотя бы один продукт), `exclude` —
   * И между полями (ни одного из списка). Поэтому исключение сильнее
   * включения: блюдо, где есть и нужный, и запрещённый продукт, не пройдёт.
   */
  async searchDishes(
    userId: string,
    query: DishSearchQueryDto,
  ): Promise<DishSearchListDto> {
    const groups = parseGroupCodes(query.groups);
    const meat = query.meat === undefined ? true : query.meat === 'true';
    const include = parseIdList(query.include, 'include');
    const exclude = parseIdList(query.exclude, 'exclude');
    const authors = parseUuidList(query.authors);

    const limit = Math.min(
      query.limit === undefined ? SEARCH_LIMIT_DEFAULT : query.limit,
      SEARCH_LIMIT_MAX,
    );
    const offset = query.offset ?? 0;
    const sort = query.sort ?? 'date';

    const params: unknown[] = [userId];
    const where: string[] = [
      'd.is_published = true',
      'd.owner_user_id <> $1',
      'u.deleted_at IS NULL',
      'u.is_virtual = false',
    ];

    params.push(groups);
    where.push(`g.template_code = ANY($${params.length}::text[])`);

    if (!meat) {
      where.push(
        `NOT EXISTS (
           SELECT 1 FROM dish_ingredients mi
             JOIN products mp ON mp.id = mi.product_id
            WHERE mi.dish_id = d.id AND mp.is_meat = true
         )`,
      );
    }

    if (include.length > 0) {
      params.push(include);
      where.push(
        `EXISTS (
           SELECT 1 FROM dish_ingredients ii
            WHERE ii.dish_id = d.id
              AND ii.product_id = ANY($${params.length}::int[])
         )`,
      );
    }

    if (exclude.length > 0) {
      params.push(exclude);
      where.push(
        `NOT EXISTS (
           SELECT 1 FROM dish_ingredients ei
            WHERE ei.dish_id = d.id
              AND ei.product_id = ANY($${params.length}::int[])
         )`,
      );
    }

    if (authors.length > 0) {
      params.push(authors);
      where.push(`d.owner_user_id <> ALL($${params.length}::uuid[])`);
    }

    const text = query.q?.trim();
    if (text) {
      params.push(`%${escapeLike(text)}%`);
      where.push(`d.title ILIKE $${params.length}`);
    }

    const from = `
      FROM dishes d
      JOIN users u ON u.id = d.owner_user_id
      JOIN dish_groups g
        ON g.id = d.group_id AND g.owner_user_id = d.owner_user_id
     WHERE ${where.join(' AND ')}
    `;

    const ratingExpression =
      '(cardinality(d.downloaded_by) - cardinality(d.disliked_by))';

    const countRows: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS count ${from}`,
      params,
    );
    const total = Number(countRows[0]?.count ?? 0);

    const orderBy =
      sort === 'popular'
        ? `${ratingExpression} DESC, d.published_at DESC NULLS LAST, d.id DESC`
        : 'd.published_at DESC NULLS LAST, d.id DESC';

    const dataParams = [...params, limit, offset];
    const rows: Array<{
      id: string;
      ownerUserId: string;
      groupId: number;
      title: string;
      note: string | null;
      isPublished: boolean;
      publishedAt: Date | string | null;
      downloadedBy: string[] | null;
      dislikedBy: string[] | null;
      createdAt: Date | string;
      updatedAt: Date | string;
      authorId: string;
      authorDisplayName: string;
      authorAvatarUrl: string | null;
    }> = await this.dataSource.query(
      `SELECT d.id,
              d.owner_user_id AS "ownerUserId",
              d.group_id AS "groupId",
              d.title,
              d.note,
              d.is_published AS "isPublished",
              d.published_at AS "publishedAt",
              d.downloaded_by AS "downloadedBy",
              d.disliked_by AS "dislikedBy",
              d.created_at AS "createdAt",
              d.updated_at AS "updatedAt",
              u.id AS "authorId",
              u.display_name AS "authorDisplayName",
              u.avatar_url AS "authorAvatarUrl"
       ${from}
       ORDER BY ${orderBy}
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    const dishEntities = rows.map(
      (row) =>
        ({
          id: String(row.id),
          ownerUserId: row.ownerUserId,
          groupId: Number(row.groupId),
          title: row.title,
          note: row.note,
          isPublished: row.isPublished,
          publishedAt:
            row.publishedAt === null ? null : new Date(row.publishedAt),
          downloadedBy: row.downloadedBy ?? [],
          dislikedBy: row.dislikedBy ?? [],
          createdAt: new Date(row.createdAt),
          updatedAt: new Date(row.updatedAt),
        }) as Dish,
    );

    const dishes = await this.withIngredients(
      this.dataSource.manager,
      dishEntities,
      userId,
    );

    return {
      dishes: rows.map((row, index) =>
        DishSearchItemDto.fromDish(dishes[index], {
          id: row.authorId,
          displayName: row.authorDisplayName,
          avatarUrl: row.authorAvatarUrl,
        }),
      ),
      total,
      limit,
      offset,
    };
  }

  /**
   * Опубликованные блюда автора по системным группам — чужой профиль.
   *
   * Пустые группы не отдаются: вкладка «Кулинарная книга» в профиле —
   * витрина, а не оглавление. Личные группы не показываются: это
   * внутренняя раскладка книги, и постороннему она не нужна.
   *
   * `ensureBook` здесь **не вызывается**: заход гостя в чужой профиль
   * не должен выдавать хозяину стартовые рецепты. Опубликовать блюдо
   * без книги всё равно нельзя.
   */
  async dishesOfUser(
    authorId: string,
    viewerUserId: string,
  ): Promise<UserPublicDishesDto> {
    const manager = this.dataSource.manager;

    const groups: Array<{
      id: number;
      name: string;
      templateCode: DishTemplateCode;
      sortOrder: number;
    }> = await manager.query(
      `SELECT id, name, template_code AS "templateCode", sort_order AS "sortOrder"
         FROM dish_groups
        WHERE owner_user_id = $1 AND template_code IS NOT NULL
        ORDER BY sort_order ASC, id ASC`,
      [authorId],
    );

    if (groups.length === 0) return { groups: [] };

    const rows: Dish[] = await manager.query(
      `SELECT d.id,
              d.owner_user_id AS "ownerUserId",
              d.group_id AS "groupId",
              d.title,
              d.note,
              d.is_published AS "isPublished",
              d.published_at AS "publishedAt",
              d.downloaded_by AS "downloadedBy",
              d.disliked_by AS "dislikedBy",
              d.created_at AS "createdAt",
              d.updated_at AS "updatedAt"
         FROM dishes d
        WHERE d.owner_user_id = $1
          AND d.is_published = true
          AND d.group_id = ANY($2::int[])
        ORDER BY d.id ASC`,
      [authorId, groups.map((group) => Number(group.id))],
    );

    const entities = rows.map(
      (row) =>
        ({
          ...row,
          id: String(row.id),
          groupId: Number(row.groupId),
          publishedAt:
            row.publishedAt === null ? null : new Date(row.publishedAt),
          downloadedBy: row.downloadedBy ?? [],
          dislikedBy: row.dislikedBy ?? [],
          createdAt: new Date(row.createdAt),
          updatedAt: new Date(row.updatedAt),
        }) as Dish,
    );

    const dishes = await this.withIngredients(manager, entities, viewerUserId);
    const byGroup = new Map<number, DishDto[]>();
    for (const dish of dishes) {
      const list = byGroup.get(dish.groupId) ?? [];
      list.push(dish);
      byGroup.set(dish.groupId, list);
    }

    const result: PublicDishGroupDto[] = [];
    for (const group of groups) {
      const groupDishes = byGroup.get(Number(group.id));
      if (!groupDishes || groupDishes.length === 0) continue;

      result.push({
        id: Number(group.id),
        name: group.name,
        templateCode: group.templateCode,
        isSystem: true,
        dishes: groupDishes,
      });
    }

    return { groups: result };
  }

  // ───────────────────────── внутреннее ─────────────────────────

  /** Админская ручка: не-админ получает 403, без токена — 401 от guard-а. */
  private assertAdmin(userId: string): void {
    if (!isAdminUser(userId)) {
      throw new ForbiddenException('Раздел только для администратора');
    }
  }

  /** Моё блюдо (с группой) или 404: чужое не существует. */
  private async findOwnedDish(
    manager: EntityManager,
    userId: string,
    id: number,
  ): Promise<Dish> {
    const dish = await manager.findOne(Dish, {
      where: { id: String(id), ownerUserId: userId },
      relations: { group: true },
    });
    if (!dish) throw new NotFoundException('Блюдо не найдено');

    return dish;
  }

  /** Группа владельца или 404: чужая группа книги не существует. */
  private async findOwnedGroup(
    manager: EntityManager,
    userId: string,
    groupId: number,
  ): Promise<DishGroup> {
    const group = await manager.findOne(DishGroup, {
      where: { id: groupId, ownerUserId: userId },
    });
    if (!group) throw new NotFoundException('Группа не найдена');

    return group;
  }

  /**
   * Моя строка состава (вместе с продуктом) или 404.
   *
   * Проверка идёт через блюдо: строка принадлежит не человеку, а блюду,
   * и «мой продукт» означает «продукт в моём блюде».
   */
  private async findOwnedIngredient(
    manager: EntityManager,
    userId: string,
    id: number,
  ): Promise<DishIngredient> {
    const ingredient = await manager.findOne(DishIngredient, {
      where: { id: String(id) },
      relations: { product: true },
    });
    if (!ingredient) throw new NotFoundException('Продукт в блюде не найден');

    await this.findOwnedDish(manager, userId, Number(ingredient.dishId));

    return ingredient;
  }

  /** Состав для нескольких блюд — одним запросом, а не N+1. */
  private async withIngredients(
    manager: EntityManager,
    dishes: Dish[],
    viewerUserId: string,
  ): Promise<DishDto[]> {
    if (dishes.length === 0) return [];

    const ingredients = await manager.find(DishIngredient, {
      where: { dishId: In(dishes.map((dish) => dish.id)) },
      relations: { product: true },
      order: { dishId: 'ASC', id: 'ASC' },
    });

    return dishes.map((dish) =>
      DishDto.from(
        dish,
        ingredients.filter((ingredient) => ingredient.dishId === dish.id),
        viewerUserId,
      ),
    );
  }
}

// ───────────────────────── разбор параметров поиска ─────────────────────────

/** Экранирование `%` и `_`: иначе поиск по ним превращается в «найди всё». */
function escapeLike(text: string): string {
  return text.replace(/[%_\\]/g, '\\$&');
}

/** Коды групп из `groups=porridge,soup`. По умолчанию — четыре публикуемых. */
function parseGroupCodes(raw: string | undefined): DishTemplateCode[] {
  if (raw === undefined) return [...PUBLISHABLE_GROUP_CODES];

  const codes = raw
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0);

  if (codes.length === 0) {
    throw new BadRequestException('groups: укажи хотя бы один код группы');
  }

  return codes.map((code) => {
    if (!(DISH_TEMPLATE_CODES as readonly string[]).includes(code)) {
      throw new BadRequestException(
        `groups: неизвестный код «${code}» — porridge, soup, salad, drink или other`,
      );
    }

    return code as DishTemplateCode;
  });
}

/** Id продуктов из `include=7,22`. Дубликаты убираются. */
function parseIdList(raw: string | undefined, field: string): number[] {
  if (raw === undefined || raw.trim() === '') return [];

  const ids = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  const result: number[] = [];
  for (const value of ids) {
    if (!/^\d+$/.test(value)) {
      throw new BadRequestException(`${field}: id продукта — целое число`);
    }
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new BadRequestException(`${field}: id продукта — положительное число`);
    }
    if (!result.includes(id)) result.push(id);
  }

  return result;
}

/** UUID авторов из `authors=…`. */
function parseUuidList(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [];

  const ids = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  const result: string[] = [];
  for (const value of ids) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    ) {
      throw new BadRequestException('authors: id автора должен быть uuid');
    }
    if (!result.includes(value)) result.push(value);
  }

  return result;
}

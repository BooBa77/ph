import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';
import { adminUserIds } from './../src/calendar/admin';
import {
  DISH_TEMPLATE_CODES,
  DISH_TEMPLATE_NAMES,
  DISH_TEMPLATE_SORT,
  LAST_PERSONAL_GROUP_SORT,
} from './../src/meals/meal.types';

/**
 * Питание (e2e): справочник продуктов, кулинарная книга, публикация,
 * копирование, рейтинг и поиск (14.12.2026).
 *
 * Проверяем то, что даёт вес: **состав блюда считается в граммах**
 * (количество × вес единицы), продукт в блюде один раз (409, а не две
 * строки с одним и тем же), чужое неопубликованное блюдо не существует
 * (404) и справочник отдаётся только чтением.
 *
 * Отдельно — правила книги: у нового человека пять системных групп и три
 * стартовых рецепта, у старого книги стартовых нет, личные группы
 * удаляются с переносом блюд в «Прочее», публикация возможна только
 * в четырёх системных группах и только с составом, а копия чужого
 * рецепта поднимает рейтинг на одного человека, сколько бы копий он
 * ни сделал.
 *
 * Свои продукты и пользователей тест заводит сам: справочник
 * общесистемный, и зависеть от залитого сида он не должен. Убирает
 * за собой тоже сам.
 */
describe('Питание (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let ownerId: string;
  let ownerToken: string;
  let strangerId: string;
  let strangerToken: string;
  let thirdId: string;
  let thirdToken: string;
  let oldId: string;
  let oldToken: string;

  let deletedUserId: string;
  let virtualUserId: string;
  let deletedDishId: string;
  let virtualDishId: string;

  let adminToken: string;

  /** Продукты теста: граммы (вес единицы 1), банка (340 г), упаковка (100 г). */
  let gramProductId: number;
  let canProductId: number;
  let packProductId: number;
  let archivedProductId: number;

  /** Продукты, созданные через админку: их надо убрать за собой. */
  const adminProductIds: number[] = [];

  /** Старое блюдо пользователя, у которого книга «уже была». */
  let oldDishId: string;

  /** Системные группы владельца: id по коду. */
  let systemGroups: Record<string, number>;
  let defaultGroupId: number;

  let lastCode: string | null = null;

  const stamp = Date.now();
  const ownerEmail = `meals-e2e-${stamp}@example.com`;
  const strangerEmail = `meals-e2e-stranger-${stamp}@example.com`;
  const thirdEmail = `meals-e2e-third-${stamp}@example.com`;
  const oldEmail = `meals-e2e-old-${stamp}@example.com`;

  const gramName = `e2e-крупа-${stamp}`;
  const canName = `e2e-тушёнка-${stamp}`;
  const packName = `e2e-упаковка-${stamp}`;
  const archivedName = `e2e-архив-${stamp}`;

  /** Уникальный префикс названий для поиска. */
  const searchPrefix = `e2e-поиск-${stamp}`;

  async function login(mail: string): Promise<{ token: string; id: string }> {
    await request(app.getHttpServer())
      .post('/api/auth/request-code')
      .send({ email: mail })
      .expect(200);

    const verified = await request(app.getHttpServer())
      .post('/api/auth/verify-code')
      .send({ email: mail, code: lastCode })
      .expect(200);

    return {
      token: verified.body.accessToken as string,
      id: verified.body.user.id as string,
    };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SmtpService)
      .useValue({ sendEmail: vi.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();

    dataSource = moduleFixture.get(DataSource);

    const emailCodeService = moduleFixture.get(EmailCodeService);
    const realCreateCode = emailCodeService.createCode.bind(emailCodeService);
    vi.spyOn(emailCodeService, 'createCode').mockImplementation((mail) => {
      lastCode = realCreateCode(mail);
      return lastCode;
    });

    const owner = await login(ownerEmail);
    ownerToken = owner.token;
    ownerId = owner.id;

    const stranger = await login(strangerEmail);
    strangerToken = stranger.token;
    strangerId = stranger.id;

    const third = await login(thirdEmail);
    thirdToken = third.token;
    thirdId = third.id;

    const old = await login(oldEmail);
    oldToken = old.token;
    oldId = old.id;

    // Админ — отдельным токеном: `JwtStrategy` проверяет подпись, а
    // `isAdminUser` — UUID из списка, живую учётку заводить не нужно.
    const jwtService = moduleFixture.get(JwtService);
    adminToken = await jwtService.signAsync({
      sub: adminUserIds()[0] as string,
    });

    gramProductId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams)
         VALUES ($1, 'g', 1) RETURNING id`,
        [gramName],
      )
    )[0].id as number;
    canProductId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams, is_meat)
         VALUES ($1, 'can', 340, true) RETURNING id`,
        [canName],
      )
    )[0].id as number;
    packProductId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams)
         VALUES ($1, 'pack', 100) RETURNING id`,
        [packName],
      )
    )[0].id as number;
    archivedProductId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams, is_active)
         VALUES ($1, 'g', 1, false) RETURNING id`,
        [archivedName],
      )
    )[0].id as number;

    // «Старый» пользователь: книга уже была — отметка и системные группы
    // ставим вручную, как их поставила бы миграция 132. Стартовых рецептов
    // у такой книги быть не должно, а старое блюдо лежит в «Прочем».
    await dataSource.query(
      `INSERT INTO dish_book_state (user_id) VALUES ($1)`,
      [oldId],
    );

    const oldGroupIds: Record<string, number> = {};
    for (const code of DISH_TEMPLATE_CODES) {
      const [group] = await dataSource.query(
        `INSERT INTO dish_groups (owner_user_id, template_code, name, sort_order)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [oldId, code, DISH_TEMPLATE_NAMES[code], DISH_TEMPLATE_SORT[code]],
      );
      oldGroupIds[code] = Number(group.id);
    }

    oldDishId = String(
      (
        await dataSource.query(
          `INSERT INTO dishes (owner_user_id, group_id, title)
           VALUES ($1, $2, 'Старое блюдо') RETURNING id`,
          [oldId, oldGroupIds.other],
        )
      )[0].id,
    );

    // Удалённый и виртуальный авторы: их опубликованные рецепты не должны
    // попадать в поиск. Строки заводим в базе — войти они всё равно не могут.
    deletedUserId = (
      await dataSource.query(
        `INSERT INTO users (display_name, deleted_at)
         VALUES ($1, now()) RETURNING id`,
        [`Удалённый автор ${stamp}`],
      )
    )[0].id as string;
    virtualUserId = (
      await dataSource.query(
        `INSERT INTO users (display_name, is_virtual, virtual_owner_user_id)
         VALUES ($1, true, $2) RETURNING id`,
        [`Виртуальный автор ${stamp}`, ownerId],
      )
    )[0].id as string;

    for (const userId of [deletedUserId, virtualUserId]) {
      const [group] = await dataSource.query(
        `INSERT INTO dish_groups (owner_user_id, template_code, name, sort_order)
         VALUES ($1, 'porridge', 'Каши', 0) RETURNING id`,
        [userId],
      );
      const dishId = String(
        (
          await dataSource.query(
            `INSERT INTO dishes (owner_user_id, group_id, title, is_published, published_at)
             VALUES ($1, $2, $3, true, now()) RETURNING id`,
            [userId, group.id, `${searchPrefix} скрытый автор`],
          )
        )[0].id,
      );

      if (userId === deletedUserId) deletedDishId = dishId;
      else virtualDishId = dishId;
    }
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      const userIds = [
        ownerId,
        strangerId,
        thirdId,
        oldId,
        deletedUserId,
        virtualUserId,
      ].filter(Boolean);

      // Блюда раньше групп: `dishes.group_id` держит группу RESTRICT.
      await dataSource.query(
        'DELETE FROM dishes WHERE owner_user_id = ANY($1::uuid[])',
        [userIds],
      );
      await dataSource.query(
        'DELETE FROM dish_groups WHERE owner_user_id = ANY($1::uuid[])',
        [userIds],
      );
      await dataSource.query(
        'DELETE FROM dish_book_state WHERE user_id = ANY($1::uuid[])',
        [userIds],
      );

      // Виртуальный держит владельца внешним ключом RESTRICT.
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [deletedUserId, virtualUserId].filter(Boolean),
      ]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [ownerId, strangerId, thirdId, oldId].filter(Boolean),
      ]);

      await dataSource.query('DELETE FROM products WHERE id = ANY($1::int[])', [
        [
          gramProductId,
          canProductId,
          packProductId,
          archivedProductId,
          ...adminProductIds,
        ].filter(Boolean),
      ]);
    }
    await app?.close();
  });

  function call(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: unknown,
  ) {
    const agent = request(app.getHttpServer())[method](path).set(
      'Authorization',
      `Bearer ${token}`,
    );

    return body === undefined ? agent : agent.send(body as object);
  }

  /** Созданное блюдо как объект ответа. */
  async function createDish(
    token: string,
    title: string,
    groupId?: number,
  ): Promise<Record<string, any>> {
    const response = await call('post', '/api/dishes', token, {
      title,
      ...(groupId === undefined ? {} : { groupId }),
    });
    expect(response.status).toBe(201);

    return response.body as Record<string, any>;
  }

  async function addIngredient(
    token: string,
    dishId: string,
    productId: number,
    amount: number,
  ): Promise<Record<string, any>> {
    const response = await call(
      'post',
      `/api/dishes/${dishId}/ingredients`,
      token,
      { productId, amount },
    );
    expect(response.status).toBe(201);

    return response.body as Record<string, any>;
  }

  /** Опубликовать (или снять) блюдо и проверить статус. */
  async function setPublished(
    token: string,
    dishId: string,
    isPublished: boolean,
  ): Promise<Record<string, any>> {
    const response = await call('patch', `/api/dishes/${dishId}`, token, {
      isPublished,
    });
    expect(response.status).toBe(200);

    return response.body as Record<string, any>;
  }

  /** Моё блюдо из общего списка. */
  async function findOwnDish(
    token: string,
    dishId: string,
  ): Promise<Record<string, any> | undefined> {
    const response = await call('get', '/api/dishes', token).expect(200);

    return (response.body.dishes as Array<Record<string, any>>).find(
      (dish) => dish.id === dishId,
    );
  }

  /** Параметры поиска в query string. */
  function search(token: string, params: Record<string, string | number | undefined>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }

    return call('get', `/api/dishes/search?${query.toString()}`, token);
  }

  function groupByCode(
    groups: Array<Record<string, any>>,
    code: string,
  ): Record<string, any> | undefined {
    return groups.find((group) => group.templateCode === code);
  }

  // ───────────────────── справочник продуктов: чтение ─────────────────────

  describe('справочник продуктов', () => {
    it('находит продукт по подстроке названия', async () => {
      const response = await call(
        'get',
        `/api/products?search=${encodeURIComponent('тушёнка')}`,
        ownerToken,
      ).expect(200);

      const products = response.body.products as Array<{ id: number }>;
      expect(products.map((product) => product.id)).toContain(canProductId);
    });

    it('без строки поиска отдаёт пустой список, а не весь справочник', async () => {
      const response = await call('get', '/api/products', ownerToken).expect(200);

      expect(response.body.products).toEqual([]);
    });

    it('«%» не превращается в «найди всё»', async () => {
      const response = await call(
        'get',
        `/api/products?search=${encodeURIComponent('%')}`,
        ownerToken,
      ).expect(200);

      expect(response.body.products).toEqual([]);
    });

    it('архивный продукт в публичном поиске не предлагается', async () => {
      const response = await call(
        'get',
        `/api/products?search=${encodeURIComponent(archivedName)}`,
        ownerToken,
      ).expect(200);

      expect(response.body.products).toEqual([]);
    });

    it('без токена справочник закрыт', async () => {
      await request(app.getHttpServer()).get('/api/products?search=гречка').expect(401);
    });
  });

  // ───────────────────────── книга: новая и старая ─────────────────────────

  describe('книга: новая и старая', () => {
    it('у нового человека пять системных групп и три стартовых рецепта', async () => {
      const response = await call('get', '/api/dish-groups', ownerToken).expect(200);

      const groups = response.body.groups as Array<Record<string, any>>;
      expect(groups).toHaveLength(5);

      expect(groups.map((group) => group.templateCode)).toEqual([
        'porridge',
        'soup',
        'salad',
        'drink',
        'other',
      ]);
      expect(groups.map((group) => group.name)).toEqual([
        'Каши',
        'Супы',
        'Салаты',
        'Напитки',
        'Прочее',
      ]);
      expect(groups.every((group) => group.isSystem === true)).toBe(true);
      expect(groups.map((group) => group.sortOrder)).toEqual([
        0,
        1,
        2,
        3,
        1000000,
      ]);

      const other = groupByCode(groups, 'other')!;
      expect(response.body.defaultGroupId).toBe(other.id);

      expect(groupByCode(groups, 'porridge')?.dishCount).toBe(1);
      expect(groupByCode(groups, 'soup')?.dishCount).toBe(0);
      expect(groupByCode(groups, 'salad')?.dishCount).toBe(1);
      expect(groupByCode(groups, 'drink')?.dishCount).toBe(1);
      expect(other.dishCount).toBe(0);

      systemGroups = Object.fromEntries(
        groups.map((group) => [String(group.templateCode), Number(group.id)]),
      );
      defaultGroupId = Number(other.id);

      // Второе открытие не выдаёт стартовые повторно.
      const again = await call('get', '/api/dish-groups', ownerToken).expect(200);
      expect(again.body.groups).toHaveLength(5);
    });

    it('стартовые рецепты приходят обычными личными блюдами', async () => {
      const response = await call('get', '/api/dishes', ownerToken).expect(200);

      const dishes = response.body.dishes as Array<Record<string, any>>;
      expect(dishes).toHaveLength(3);
      expect(dishes.map((dish) => dish.title).sort()).toEqual(
        ['Гречка с тушёнкой', 'Компот из сухофруктов', 'Салат с кириешками и фасолью'].sort(),
      );

      const porridge = dishes.find((dish) => dish.title === 'Гречка с тушёнкой')!;
      expect(porridge.groupId).toBe(systemGroups.porridge);
      expect(porridge.ingredients).toHaveLength(4);
      expect(porridge.isPublished).toBe(false);
      expect(porridge.rating).toBe(0);

      const salad = dishes.find((dish) => dish.title === 'Салат с кириешками и фасолью')!;
      expect(salad.groupId).toBe(systemGroups.salad);
      expect(salad.ingredients).toHaveLength(4);

      const compote = dishes.find((dish) => dish.title === 'Компот из сухофруктов')!;
      expect(compote.groupId).toBe(systemGroups.drink);
      expect(compote.ingredients).toHaveLength(2);

      expect(response.body.groups).toHaveLength(5);
      expect(response.body.defaultGroupId).toBe(defaultGroupId);
    });

    it('у старой книги пять групп, но нет стартовых, а блюдо в «Прочем»', async () => {
      const groupsResponse = await call('get', '/api/dish-groups', oldToken).expect(200);
      expect(groupsResponse.body.groups).toHaveLength(5);

      const dishesResponse = await call('get', '/api/dishes', oldToken).expect(200);
      const dishes = dishesResponse.body.dishes as Array<Record<string, any>>;

      expect(dishes).toHaveLength(1);
      expect(dishes[0].id).toBe(oldDishId);
      expect(dishes[0].title).toBe('Старое блюдо');
      expect(dishes[0].groupId).toBe(
        Number(groupByCode(groupsResponse.body.groups, 'other')!.id),
      );
    });
  });

  // ─────────────────────────── личные группы ───────────────────────────

  describe('личные группы', () => {
    let firstGroupId: number;
    let secondGroupId: number;

    it('создаются после системных, имя уникально без учёта регистра', async () => {
      const created = await call('post', '/api/dish-groups', ownerToken, {
        name: '  Личная A  ',
      }).expect(201);

      expect(created.body.groups).toHaveLength(6);
      const personal = (created.body.groups as Array<Record<string, any>>).find(
        (group) => group.name === 'Личная A',
      )!;
      expect(personal.isSystem).toBe(false);
      expect(personal.templateCode).toBeNull();
      expect(personal.sortOrder).toBe(4);
      firstGroupId = Number(personal.id);

      await call('post', '/api/dish-groups', ownerToken, {
        name: 'личная a',
      }).expect(409);

      await call('post', '/api/dish-groups', ownerToken, { name: '   ' }).expect(400);
    });

    it('переименовывается только личная', async () => {
      const renamed = await call(
        'patch',
        `/api/dish-groups/${firstGroupId}`,
        ownerToken,
        { name: 'Личная A2' },
      ).expect(200);

      expect(
        (renamed.body.groups as Array<Record<string, any>>).find(
          (group) => Number(group.id) === firstGroupId,
        )?.name,
      ).toBe('Личная A2');

      await call(
        'patch',
        `/api/dish-groups/${systemGroups.porridge}`,
        ownerToken,
        { name: 'Каши-2' },
      ).expect(409);
    });

    it('системные нельзя удалить и переставить', async () => {
      await call(
        'delete',
        `/api/dish-groups/${systemGroups.other}`,
        ownerToken,
      ).expect(409);
      await call(
        'patch',
        `/api/dish-groups/${systemGroups.porridge}/move`,
        ownerToken,
        { direction: 'down' },
      ).expect(409);
    });

    it('личная группа двигается на соседнюю и не выходит за границы', async () => {
      const created = await call('post', '/api/dish-groups', ownerToken, {
        name: 'Личная B',
      }).expect(201);
      const second = (created.body.groups as Array<Record<string, any>>).find(
        (group) => group.name === 'Личная B',
      )!;
      secondGroupId = Number(second.id);
      expect(second.sortOrder).toBe(5);

      const movedUp = await call(
        'patch',
        `/api/dish-groups/${secondGroupId}/move`,
        ownerToken,
        { direction: 'up' },
      ).expect(200);

      const personalAfterUp = (movedUp.body.groups as Array<Record<string, any>>)
        .filter((group) => !group.isSystem)
        .map((group) => Number(group.id));
      expect(personalAfterUp).toEqual([secondGroupId, firstGroupId]);

      const movedDown = await call(
        'patch',
        `/api/dish-groups/${secondGroupId}/move`,
        ownerToken,
        { direction: 'down' },
      ).expect(200);

      const personalAfterDown = (movedDown.body.groups as Array<Record<string, any>>)
        .filter((group) => !group.isSystem)
        .map((group) => Number(group.id));
      expect(personalAfterDown).toEqual([firstGroupId, secondGroupId]);

      // На верхней границе «вверх» ничего не меняет и не падает.
      const firstUp = await call(
        'patch',
        `/api/dish-groups/${firstGroupId}/move`,
        ownerToken,
        { direction: 'up' },
      ).expect(200);
      expect(firstUp.body.groups).toHaveLength(7);
    });

    it('удаление личной группы переносит блюда в «Прочее»', async () => {
      const dish = await createDish(ownerToken, 'Из удаляемой группы', firstGroupId);

      await call(
        'delete',
        `/api/dish-groups/${firstGroupId}`,
        ownerToken,
      ).expect(204);

      const groups = await call('get', '/api/dish-groups', ownerToken).expect(200);
      expect(
        (groups.body.groups as Array<Record<string, any>>).some(
          (group) => Number(group.id) === firstGroupId,
        ),
      ).toBe(false);

      const moved = await findOwnDish(ownerToken, dish.id as string);
      expect(moved?.groupId).toBe(defaultGroupId);
    });

    it('если места нет — 409', async () => {
      await dataSource.query(
        `UPDATE dish_groups SET sort_order = $2 WHERE id = $1`,
        [secondGroupId, LAST_PERSONAL_GROUP_SORT],
      );

      try {
        await call('post', '/api/dish-groups', ownerToken, {
          name: 'Лишняя',
        }).expect(409);
      } finally {
        await call(
          'delete',
          `/api/dish-groups/${secondGroupId}`,
          ownerToken,
        ).expect(204);
      }
    });
  });

  // ───────────────────────────── публикация ─────────────────────────────

  describe('публикация', () => {
    let personalGroupId: number;
    let publishableDishId: string;

    beforeAll(async () => {
      const created = await call('post', '/api/dish-groups', ownerToken, {
        name: 'Личное',
      }).expect(201);
      personalGroupId = Number(
        (created.body.groups as Array<Record<string, any>>).find(
          (group) => group.name === 'Личное',
        )!.id,
      );
    });

    it('пустое блюдо опубликовать нельзя', async () => {
      const dish = await createDish(ownerToken, 'Пустое блюдо', systemGroups.porridge);

      await call('patch', `/api/dishes/${dish.id}`, ownerToken, {
        isPublished: true,
      }).expect(400);
    });

    it('публикуется блюдо в системной группе с составом', async () => {
      const dish = await createDish(
        ownerToken,
        'Каша на публикацию',
        systemGroups.porridge,
      );
      await addIngredient(ownerToken, dish.id as string, gramProductId, 100);

      const published = await setPublished(ownerToken, dish.id as string, true);
      expect(published.isPublished).toBe(true);
      expect(published.publishedAt).toBeTruthy();
      expect(published.groupId).toBe(systemGroups.porridge);

      publishableDishId = dish.id as string;
    });

    it('в личную группу публиковать нельзя', async () => {
      const dish = await createDish(ownerToken, 'Личный рецепт', personalGroupId);
      await addIngredient(ownerToken, dish.id as string, gramProductId, 50);

      await call('patch', `/api/dishes/${dish.id}`, ownerToken, {
        isPublished: true,
      }).expect(400);
    });

    it('перенос опубликованного в «Прочее» снимает публикацию молча', async () => {
      const moved = await call(
        'patch',
        `/api/dishes/${publishableDishId}`,
        ownerToken,
        { groupId: defaultGroupId },
      ).expect(200);

      expect(moved.body.groupId).toBe(defaultGroupId);
      expect(moved.body.isPublished).toBe(false);
      expect(moved.body.publishedAt).toBeNull();

      // Явная публикация в «Прочем» — уже 400 с объяснением.
      await call('patch', `/api/dishes/${publishableDishId}`, ownerToken, {
        isPublished: true,
      }).expect(400);

      // Возврат в системную группу и повторная публикация работают.
      const republished = await call(
        'patch',
        `/api/dishes/${publishableDishId}`,
        ownerToken,
        { groupId: systemGroups.porridge, isPublished: true },
      ).expect(200);
      expect(republished.body.isPublished).toBe(true);
      expect(republished.body.publishedAt).toBeTruthy();
    });
  });

  // ────────────────────────── копия и рейтинг ──────────────────────────

  describe('копия и рейтинг', () => {
    let sourceId: string;
    let unpublishedId: string;

    beforeAll(async () => {
      const source = await createDish(
        ownerToken,
        'Копируемое блюдо',
        systemGroups.porridge,
      );
      sourceId = source.id as string;
      await addIngredient(ownerToken, sourceId, gramProductId, 100);
      await addIngredient(ownerToken, sourceId, canProductId, 0.5, true);
      await setPublished(ownerToken, sourceId, true);

      const unpublished = await createDish(
        ownerToken,
        'Неопубликованное блюдо',
        systemGroups.porridge,
      );
      unpublishedId = unpublished.id as string;
      await addIngredient(ownerToken, unpublishedId, gramProductId, 10);
    });

    it('копия чужого опубликованного: две копии — один плюс к рейтингу', async () => {
      const strangerGroups = await call(
        'get',
        '/api/dish-groups',
        strangerToken,
      ).expect(200);
      const strangerPorridge = Number(
        groupByCode(strangerGroups.body.groups, 'porridge')!.id,
      );

      const first = await call(
        'post',
        `/api/dishes/${sourceId}/copy`,
        strangerToken,
      ).expect(201);
      const second = await call(
        'post',
        `/api/dishes/${sourceId}/copy`,
        strangerToken,
      ).expect(201);

      for (const copy of [first.body, second.body]) {
        expect(copy.title).toBe('Копируемое блюдо');
        expect(copy.groupId).toBe(strangerPorridge);
        expect(copy.isPublished).toBe(false);
        expect(copy.publishedAt).toBeNull();
        expect(copy.rating).toBe(0);
        expect(copy.isDownloaded).toBe(false);
        expect(copy.ingredients).toHaveLength(2);
      }

      const sourceAfter = await findOwnDish(ownerToken, sourceId);
      expect(sourceAfter?.rating).toBe(1);
      expect(sourceAfter?.isDownloaded).toBe(false);

      // Копия не наследует рейтинг источника и не становится публикацией.
      expect(first.body.id).not.toBe(second.body.id);
    });

    it('своё — 400, неопубликованное чужое — 404', async () => {
      await call('post', `/api/dishes/${sourceId}/copy`, ownerToken).expect(400);
      await call(
        'post',
        `/api/dishes/${unpublishedId}/copy`,
        strangerToken,
      ).expect(404);
      await call('post', '/api/dishes/999999999/copy', strangerToken).expect(404);
    });

    it('дизлайк переключается без дублей и не прячет блюдо', async () => {
      const disliked = await call(
        'post',
        `/api/dishes/${sourceId}/dislike`,
        strangerToken,
      ).expect(200);
      expect(disliked.body.isDisliked).toBe(true);
      expect(disliked.body.rating).toBe(0);

      const repeated = await call(
        'post',
        `/api/dishes/${sourceId}/dislike`,
        strangerToken,
      ).expect(200);
      expect(repeated.body.rating).toBe(0);

      const ownerView = await findOwnDish(ownerToken, sourceId);
      expect(ownerView?.rating).toBe(0);

      const removed = await call(
        'delete',
        `/api/dishes/${sourceId}/dislike`,
        strangerToken,
      ).expect(200);
      expect(removed.body.isDisliked).toBe(false);
      expect(removed.body.rating).toBe(1);
    });

    it('своё блюдо оценивать нельзя, неопубликованное чужое — 404', async () => {
      await call('post', `/api/dishes/${sourceId}/dislike`, ownerToken).expect(400);
      await call(
        'post',
        `/api/dishes/${unpublishedId}/dislike`,
        strangerToken,
      ).expect(404);
    });
  });

  // ─────────────────────────────── поиск ───────────────────────────────

  describe('поиск', () => {
    let meatDishId: string;
    let noMeatDishId: string;
    let saladDishId: string;
    let thirdDishId: string;
    let percentDishId: string;
    let hiddenDishId: string;

    beforeAll(async () => {
      // A: мясное блюдо в «Кашах».
      const meat = await createDish(
        ownerToken,
        `${searchPrefix} мясная каша`,
        systemGroups.porridge,
      );
      meatDishId = meat.id as string;
      await addIngredient(ownerToken, meatDishId, gramProductId, 100);
      await addIngredient(ownerToken, meatDishId, canProductId, 0.5);
      await setPublished(ownerToken, meatDishId, true);

      // B: немясное блюдо в «Супах».
      const noMeat = await createDish(
        ownerToken,
        `${searchPrefix} овощной суп`,
        systemGroups.soup,
      );
      noMeatDishId = noMeat.id as string;
      await addIngredient(ownerToken, noMeatDishId, gramProductId, 80);
      await setPublished(ownerToken, noMeatDishId, true);

      // C: немясное блюдо в «Салатах» с упаковкой — для include/exclude.
      const salad = await createDish(
        ownerToken,
        `${searchPrefix} салат`,
        systemGroups.salad,
      );
      saladDishId = salad.id as string;
      await addIngredient(ownerToken, saladDishId, packProductId, 1);
      await setPublished(ownerToken, saladDishId, true);

      // Чужой автор: его рецепт должен находиться и исключаться фильтром.
      const thirdBook = await call('get', '/api/dish-groups', thirdToken).expect(200);
      const thirdPorridge = Number(
        groupByCode(thirdBook.body.groups, 'porridge')!.id,
      );
      const thirdDish = await createDish(
        thirdToken,
        `${searchPrefix} чужой суп`,
        thirdPorridge,
      );
      thirdDishId = thirdDish.id as string;
      await addIngredient(thirdToken, thirdDishId, gramProductId, 60);
      await setPublished(thirdToken, thirdDishId, true);

      // Блюдо с «%» в названии: проверяем экранирование подстроки.
      const percent = await createDish(
        ownerToken,
        `${searchPrefix} 100%`,
        systemGroups.drink,
      );
      percentDishId = percent.id as string;
      await addIngredient(ownerToken, percentDishId, gramProductId, 10);
      await setPublished(ownerToken, percentDishId, true);

      // Опубликованное, потом снятое: в поиске его быть не должно.
      const hidden = await createDish(
        ownerToken,
        `${searchPrefix} скрытое`,
        systemGroups.porridge,
      );
      hiddenDishId = hidden.id as string;
      await addIngredient(ownerToken, hiddenDishId, gramProductId, 10);
      await setPublished(ownerToken, hiddenDishId, true);
      await setPublished(ownerToken, hiddenDishId, false);

      // Даты публикации — чтобы сортировка «по дате» была предсказуемой.
      await dataSource.query(
        `UPDATE dishes SET published_at = $2 WHERE id = $1`,
        [meatDishId, '2026-01-01T00:00:00Z'],
      );
      await dataSource.query(
        `UPDATE dishes SET published_at = $2 WHERE id = $1`,
        [noMeatDishId, '2026-01-03T00:00:00Z'],
      );
      await dataSource.query(
        `UPDATE dishes SET published_at = $2 WHERE id = $1`,
        [saladDishId, '2026-01-02T00:00:00Z'],
      );
      await dataSource.query(
        `UPDATE dishes SET published_at = $2 WHERE id = $1`,
        [thirdDishId, '2026-01-04T00:00:00Z'],
      );
      await dataSource.query(
        `UPDATE dishes SET published_at = $2 WHERE id = $1`,
        [percentDishId, '2026-01-05T00:00:00Z'],
      );

      // Рейтинги — для сортировки «по популярности»: B — 2, чужой — 1.
      await dataSource.query(
        `UPDATE dishes SET downloaded_by = $2::uuid[] WHERE id = $1`,
        [noMeatDishId, [ownerId, thirdId]],
      );
      await dataSource.query(
        `UPDATE dishes SET downloaded_by = $2::uuid[] WHERE id = $1`,
        [thirdDishId, [ownerId]],
      );
    });

    it('по умолчанию мясные блюда не исключаются, а чужие — только опубликованные', async () => {
      const response = await search(strangerToken, { q: searchPrefix }).expect(200);

      const ids = (response.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      // По дате публикации: свежие сверху. `meat` по умолчанию true —
      // это «мясные не исключены», а не «только мясные».
      expect(ids).toEqual([
        percentDishId,
        thirdDishId,
        noMeatDishId,
        saladDishId,
        meatDishId,
      ]);
      expect(ids).not.toContain(hiddenDishId);
      expect(response.body.total).toBe(5);
      expect(response.body.limit).toBe(20);
      expect(response.body.offset).toBe(0);
    });

    it('meat=false — без мясных ингредиентов', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
      }).expect(200);

      const ids = (response.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      expect(ids).toEqual([
        percentDishId,
        thirdDishId,
        noMeatDishId,
        saladDishId,
      ]);
      expect(response.body.total).toBe(4);
    });

    it('группы фильтруются по коду', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        groups: 'soup',
      }).expect(200);

      expect((response.body.dishes as Array<{ id: string }>).map((dish) => dish.id)).toEqual([
        noMeatDishId,
      ]);
    });

    it('include — ИЛИ внутри списка, exclude — сильнее включения', async () => {
      const included = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        include: String(packProductId),
      }).expect(200);
      expect((included.body.dishes as Array<{ id: string }>).map((dish) => dish.id)).toEqual([
        saladDishId,
      ]);

      const excluded = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        exclude: String(packProductId),
      }).expect(200);
      const excludedIds = (excluded.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      expect(excludedIds).toEqual([percentDishId, thirdDishId, noMeatDishId]);

      // Есть нужный продукт, но есть и запрещённый — блюдо не проходит.
      // Название сужает выбор до одного блюда, иначе include нашёл бы
      // и другие блюда с нужным продуктом без запрещённого.
      const conflict = await search(strangerToken, {
        q: `${searchPrefix} мясная`,
        include: String(gramProductId),
        exclude: String(canProductId),
      }).expect(200);
      expect(conflict.body.total).toBe(0);
    });

    it('авторов можно исключить', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        authors: thirdId,
      }).expect(200);

      const ids = (response.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      expect(ids).not.toContain(thirdDishId);
      expect(response.body.total).toBe(3);
    });

    it('сортировка по популярности: рейтинг, затем дата', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        sort: 'popular',
      }).expect(200);

      const ids = (response.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      expect(ids.slice(0, 2)).toEqual([noMeatDishId, thirdDishId]);
    });

    it('дата, limit/offset и потолок 50', async () => {
      const page = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
        sort: 'date',
        limit: 1,
        offset: 1,
      }).expect(200);

      expect(page.body.total).toBe(4);
      expect(page.body.limit).toBe(1);
      expect(page.body.offset).toBe(1);
      expect(page.body.dishes).toHaveLength(1);
      expect((page.body.dishes as Array<{ id: string }>)[0].id).toBe(thirdDishId);

      const clamped = await search(strangerToken, {
        q: searchPrefix,
        limit: 100,
      }).expect(200);
      expect(clamped.body.limit).toBe(50);
    });

    it('«%» в запросе ищется буквально', async () => {
      const response = await search(strangerToken, {
        q: `${searchPrefix} 100%`,
      }).expect(200);

      expect(
        (response.body.dishes as Array<{ id: string }>).map((dish) => dish.id),
      ).toEqual([percentDishId]);
    });

    it('удалённые и виртуальные авторы в поиск не попадают', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
      }).expect(200);

      const ids = (response.body.dishes as Array<{ id: string }>).map(
        (dish) => dish.id,
      );
      expect(ids).toHaveLength(4);
      expect(ids).not.toContain(deletedDishId);
      expect(ids).not.toContain(virtualDishId);
    });

    it('в ответе есть автор и нет лишних полей', async () => {
      const response = await search(strangerToken, {
        q: searchPrefix,
        meat: 'false',
      }).expect(200);

      const item = (response.body.dishes as Array<Record<string, any>>)[0];
      expect(item.author).toBeDefined();
      expect(Object.keys(item.author).sort()).toEqual([
        'avatarUrl',
        'displayName',
        'id',
      ]);
      expect(item).not.toHaveProperty('ownerUserId');
      expect(item).not.toHaveProperty('email');
    });

    it('некорректные параметры — 400', async () => {
      await search(strangerToken, { groups: 'каша' }).expect(400);
      await search(strangerToken, { meat: 'может' }).expect(400);
      await search(strangerToken, { authors: 'не-uuid' }).expect(400);
      await search(strangerToken, { sort: 'старое' }).expect(400);
      await search(strangerToken, { limit: 0 }).expect(400);
      await search(strangerToken, { include: 'abc' }).expect(400);
    });

    it('без токена поиск закрыт', async () => {
      await request(app.getHttpServer()).get('/api/dishes/search').expect(401);
    });
  });

  // ────────────────────────── чужой профиль ──────────────────────────

  describe('чужой профиль', () => {
    it('опубликованные рецепты по системным группам автора', async () => {
      const response = await call(
        'get',
        `/api/users/${ownerId}/dishes`,
        strangerToken,
      ).expect(200);

      const groups = response.body.groups as Array<Record<string, any>>;
      expect(groups.length).toBeGreaterThan(0);

      expect(Object.keys(groups[0]).sort()).toEqual([
        'dishes',
        'id',
        'isSystem',
        'name',
        'templateCode',
      ]);

      const codes = groups.map((group) => group.templateCode);
      const expectedOrder = ['porridge', 'soup', 'salad', 'drink', 'other'].filter(
        (code) => codes.includes(code),
      );
      expect(codes).toEqual(expectedOrder);

      for (const group of groups) {
        expect(group.isSystem).toBe(true);
        expect((group.dishes as unknown[]).length).toBeGreaterThan(0);
        for (const dish of group.dishes as Array<Record<string, any>>) {
          expect(dish.isPublished).toBe(true);
          expect(dish.groupId).toBe(group.id);
        }
      }

      const allDishIds = groups.flatMap((group) =>
        (group.dishes as Array<Record<string, any>>).map((dish) => dish.id),
      );
      expect(allDishIds).toContain(
        (await dataSource.query(
          `SELECT id FROM dishes WHERE owner_user_id = $1 AND title = 'Копируемое блюдо'`,
          [ownerId],
        ))[0].id,
      );
    });

    it('удалённый, виртуальный и несуществующий — 404', async () => {
      await call(
        'get',
        `/api/users/${deletedUserId}/dishes`,
        ownerToken,
      ).expect(404);
      await call(
        'get',
        `/api/users/${virtualUserId}/dishes`,
        ownerToken,
      ).expect(404);
      await call(
        'get',
        '/api/users/11111111-1111-4111-8111-111111111111/dishes',
        ownerToken,
      ).expect(404);
    });

    it('publishedDishesCount в профиле и public-sections', async () => {
      const [row] = await dataSource.query(
        `SELECT count(*)::int AS count FROM dishes
          WHERE owner_user_id = $1 AND is_published = true`,
        [ownerId],
      );
      const expected = Number(row.count);

      const profile = await call(
        'get',
        `/api/users/${ownerId}`,
        strangerToken,
      ).expect(200);
      expect(profile.body.publishedDishesCount).toBe(expected);
      expect(profile.body.publishedDishesCount).toBeGreaterThan(0);

      const sections = await call(
        'get',
        `/api/users/${ownerId}/public-sections`,
        strangerToken,
      ).expect(200);
      expect(sections.body.dishes).toEqual({ publishedCount: expected });
    });
  });

  // ─────────────────────────── админка продуктов ───────────────────────────

  describe('админка продуктов', () => {
    it('чужому 403, админу — все продукты, включая архивные', async () => {
      await call('get', '/api/products/admin', strangerToken).expect(403);

      const response = await call('get', '/api/products/admin', adminToken).expect(
        200,
      );
      const products = response.body.products as Array<Record<string, any>>;
      expect(products.length).toBeGreaterThan(0);

      const archived = products.find(
        (product) => product.name === archivedName,
      )!;
      expect(archived.isActive).toBe(false);
      expect(archived.isUsed).toBe(false);

      const used = products.find((product) => product.id === gramProductId)!;
      expect(used.isUsed).toBe(true);
    });

    it('создание: уникальность, единица, вес', async () => {
      const name = `e2e-админ-продукт-${stamp}`;
      const created = await call('post', '/api/products/admin', adminToken, {
        name,
        unit: 'g',
        weightPerUnitGrams: 1,
        isMeat: true,
        category: 'grain',
      }).expect(201);
      adminProductIds.push(Number(created.body.id));

      expect(created.body.isActive).toBe(true);
      expect(created.body.isUsed).toBe(false);
      expect(created.body.isMeat).toBe(true);
      expect(created.body.category).toBe('grain');

      await call('post', '/api/products/admin', adminToken, {
        name: name.toUpperCase(),
        unit: 'g',
        weightPerUnitGrams: 1,
      }).expect(409);

      await call('post', '/api/products/admin', adminToken, {
        name: `e2e-плохая-единица-${stamp}`,
        unit: 'kg',
        weightPerUnitGrams: 1,
      }).expect(400);
      await call('post', '/api/products/admin', adminToken, {
        name: `e2e-плохой-вес-${stamp}`,
        unit: 'g',
        weightPerUnitGrams: -1,
      }).expect(400);
    });

    it('мясность и категория продукта правятся и сохраняются в архиве', async () => {
      const created = await call('post', '/api/products/admin', adminToken, {
        name: `e2e-мясной-${stamp}`,
        unit: 'piece',
        weightPerUnitGrams: 90,
      }).expect(201);
      const productId = Number(created.body.id);
      adminProductIds.push(productId);
      expect(created.body.isMeat).toBe(false);
      expect(created.body.category).toBe('other');

      const moved = await call(
        'patch',
        `/api/products/admin/${productId}`,
        adminToken,
        { category: 'dairy' },
      ).expect(200);
      expect(moved.body.category).toBe('dairy');

      const meat = await call(
        'patch',
        `/api/products/admin/${productId}`,
        adminToken,
        { isMeat: true },
      ).expect(200);
      expect(meat.body.isMeat).toBe(true);

      const archived = await call(
        'patch',
        `/api/products/admin/${productId}`,
        adminToken,
        { isActive: false },
      ).expect(200);
      expect(archived.body.isActive).toBe(false);
      // Флаг и категория не сбрасываются архивом: старые рецепты считают
      // продукт мясным, а админка продолжает показывать его в своей секции.
      expect(archived.body.isMeat).toBe(true);
      expect(archived.body.category).toBe('dairy');

      await call(
        'patch',
        `/api/products/admin/${productId}`,
        adminToken,
        { category: 'kg' },
      ).expect(400);
    });

    it('единицу используемого продукта менять нельзя, вес можно', async () => {
      await call('patch', `/api/products/admin/${gramProductId}`, adminToken, {
        unit: 'piece',
      }).expect(400);

      const changed = await call(
        'patch',
        `/api/products/admin/${gramProductId}`,
        adminToken,
        { weightPerUnitGrams: 2 },
      ).expect(200);
      expect(changed.body.weightPerUnitGrams).toBe(2);

      // Возвращаем вес: дальше на нём считаются другие проверки.
      await call('patch', `/api/products/admin/${gramProductId}`, adminToken, {
        weightPerUnitGrams: 1,
      }).expect(200);
    });

    it('архивный продукт остаётся в старых рецептах, но не добавляется в новые', async () => {
      const archivedDishProduct = (
        await dataSource.query(
          `INSERT INTO products (name, unit, weight_per_unit_grams)
           VALUES ($1, 'pack', 50) RETURNING id`,
          [`e2e-архивируемый-${stamp}`],
        )
      )[0].id as number;
      adminProductIds.push(archivedDishProduct);

      const dish = await createDish(ownerToken, 'Блюдо с архивируемым', systemGroups.soup);
      await addIngredient(ownerToken, dish.id as string, archivedDishProduct, 2);

      await call(
        'patch',
        `/api/products/admin/${archivedDishProduct}`,
        adminToken,
        { isActive: false },
      ).expect(200);

      const after = await findOwnDish(ownerToken, dish.id as string);
      expect(after?.totalGrams).toBe(100);

      await call(
        'post',
        `/api/dishes/${dish.id}/ingredients`,
        ownerToken,
        { productId: archivedDishProduct, amount: 1 },
      ).expect(400);

      const publicSearch = await call(
        'get',
        `/api/products?search=${encodeURIComponent(`e2e-архивируемый-${stamp}`)}`,
        ownerToken,
      ).expect(200);
      expect(publicSearch.body.products).toEqual([]);
    });

    it('архивный продукт из миграции не добавляется в рецепт', async () => {
      const dish = await createDish(ownerToken, 'Блюдо с архивным', systemGroups.soup);
      const response = await call(
        'post',
        `/api/dishes/${dish.id}/ingredients`,
        ownerToken,
        { productId: archivedProductId, amount: 1 },
      ).expect(400);

      expect(response.body.message).toContain('Продукт в архиве');
    });
  });
});

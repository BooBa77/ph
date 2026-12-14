import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { EmailCodeService } from './../src/email/services/email-code.service';
import { SmtpService } from './../src/email/services/smtp.service';

/**
 * «Питание» похода (e2e): едоки, рецепты, мясной флаг, ручные строки.
 *
 * Проверяем то, ради чего раскладка существует:
 * - **рецепт считается на едоков**, мясное — без вегетарианцев;
 * - **ручная строка абсолютная** и складывается с рецептом в одну строку;
 * - **отдельное питание** выключает человека из едоков;
 * - **права**: читает состав, правит завхоз или организатор, чужие блюда
 *   не ставятся, посторонний не видит раскладку, у мечты её нет.
 *
 * Свой поход, продукты и блюда тест заводит сам и убирает за собой:
 * справочник продуктов общесистемный, зависеть от залитого сида нельзя.
 */
describe('Питание похода (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;

  let organizerId: string;
  let organizerToken: string;
  let memberId: string;
  let memberToken: string;
  let strangerId: string;
  let strangerToken: string;

  let objectId: string;
  let gramId: number;
  let canId: number;

  let tripId: string;
  let ideaTripId: string;

  let organizerDishId: string;
  let memberDishId: string;
  /**
   * Снимки блюд в приёмах (14.12.2026): блюдо в приёме — копия рецепта,
   * и удаление с исключениями адресуются id снимка, а не id рецепта.
   */
  let breakfastDishId: string;
  let secondBreakfastDishId: string;
  let thirdBreakfastDishId: string;
  let myBreakfastDishId: string;

  let lastCode: string | null = null;

  const objectName = `e2e-питание-${Date.now()}`;
  const gramName = `e2e-крупа-${Date.now()}`;
  const canName = `e2e-тушёнка-${Date.now()}`;
  const organizerDishTitle = `e2e-каша-${Date.now()}`;
  const memberDishTitle = `e2e-салат-${Date.now()}`;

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

  const tripProductIds = new Map<string, number>();

  /** Id продукта похода по имени: план ссылается на свои продукты. */
  async function tripProductId(name: string): Promise<number> {
    const cached = tripProductIds.get(name);
    if (cached !== undefined) return cached;

    const plan = await readPlan(organizerToken);
    const meals = plan.meals as Array<{
      products: Array<{ productId: number; name: string }>;
    }>;

    for (const meal of meals) {
      const product = meal.products.find((row) => row.name === name);
      if (product) {
        tripProductIds.set(name, product.productId);
        return product.productId;
      }
    }

    throw new Error(`Продукта «${name}» нет в плане похода`);
  }

  /** Ручная строка по названию: продукт похода заводится или копируется сам. */
  function addLine(day: number, kind: string, name: string, amount: number) {
    return call(
      'post',
      `/api/trips/${tripId}/meals/${day}/${kind}/lines`,
      organizerToken,
    ).send({ name, amount });
  }

  function call(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  }

  /**
   * Назначить завхоза: с 14.12.2026 публичного слоя нет, пока роль
   * `quartermaster` никому не дана. Организатору роль ставим обычной
   * ручкой ролей — отдельного поля нет.
   */
  async function assignQuartermaster(
    targetTripId: string,
    userId: string,
    token: string,
  ): Promise<void> {
    await call(
      'put',
      `/api/trips/${targetTripId}/participants/${userId}/roles`,
      token,
    )
      .send({ roleCodes: ['quartermaster'] })
      .expect(200);
  }

  /**
   * Дата похода с заданным местным часом (Иркутск, UTC+8). Тесты работают
   * с первым днём и приёмом «завтрак»; если старт поставить «сейчас»,
   * правило скрытия приёмов первого дня уберёт завтрак и обед — и тест
   * проверял бы не то.
   */
  function tripDate(daysFromNow: number, hour: number): string {
    const value = new Date(Date.now() + daysFromNow * 86_400_000);
    value.setHours(hour, 0, 0, 0);

    return value.toISOString();
  }

  async function readPlan(token: string): Promise<Record<string, unknown>> {
    const response = await call('get', `/api/trips/${tripId}/meal-plan`, token).expect(200);

    return response.body as Record<string, unknown>;
  }

  /** План произвольного похода: у сценарных проверок свои походы. */
  async function readPlanOf(trip: string): Promise<Record<string, unknown>> {
    const response = await call(
      'get',
      `/api/trips/${trip}/meal-plan`,
      organizerToken,
    ).expect(200);

    return response.body as Record<string, unknown>;
  }

  /**
   * Убрать тестовые походы.
   *
   * Снимки блюд чистим первыми: `trip_meal_dish_ingredients` держит продукт
   * похода через `RESTRICT`, а `trip_products` уходят каскадом с походом.
   * При прямом `DELETE FROM trips` порядок каскадов не гарантирован, и
   * удаление упирается в этот `RESTRICT` — поэтому состав убираем сами.
   */
  async function deleteTrips(ids: string[]): Promise<void> {
    const existing = ids.filter((id) => Boolean(id));
    if (existing.length === 0) return;

    await dataSource.query(
      `DELETE FROM trip_meal_dishes
        WHERE meal_id IN (
          SELECT id FROM trip_meals WHERE trip_id = ANY($1::bigint[])
        )`,
      [existing],
    );
    await dataSource.query(
      'DELETE FROM trips WHERE id = ANY($1::bigint[])',
      [existing],
    );
  }

  /** Личная еда: свой слой у того, кто питается отдельно. */
  async function readMyPlan(token: string): Promise<Record<string, unknown>> {
    const response = await call('get', `/api/trips/${tripId}/my-meal-plan`, token).expect(200);

    return response.body as Record<string, unknown>;
  }

  async function readChecks(token: string): Promise<
    Array<{
      productId: number;
      name: string;
      needAmount: number;
      isBought: boolean;
      isHome: boolean;
      boughtAmount: number | null;
      boughtByName: string | null;
      isOrphaned: boolean;
    }>
  > {
    const response = await call('get', `/api/trips/${tripId}/meal-checks`, token).expect(200);

    return response.body.checks as never;
  }

  /** Личный чек-лист: проекция личной раскладки и свои отметки. */
  async function readMyChecks(token: string): Promise<
    Array<{
      productId: number;
      name: string;
      needAmount: number;
      isBought: boolean;
      boughtAmount: number | null;
      isOrphaned: boolean;
    }>
  > {
    const response = await call('get', `/api/trips/${tripId}/my-meal-checks`, token).expect(200);

    return response.body.checks as never;
  }

  function productOf(
    plan: Record<string, unknown>,
    name: string,
  ): { amount: number; recipeAmount: number; manualAmount: number; isMeat: boolean } {
    const meals = plan.meals as Array<{
      products: Array<{
        name: string;
        amount: number;
        recipeAmount: number;
        manualAmount: number;
        isMeat: boolean;
      }>;
    }>;

    const rows = meals
      .flatMap((meal) => meal.products)
      .filter((product) => product.name === name);

    if (rows.length === 0) throw new Error(`В раскладке нет продукта ${name}`);

    // Строка раскладки — на приём; для итогов по походу суммируем приёмы.
    return {
      amount: rows.reduce((sum, row) => sum + row.amount, 0),
      recipeAmount: rows.reduce((sum, row) => sum + row.recipeAmount, 0),
      manualAmount: rows.reduce((sum, row) => sum + row.manualAmount, 0),
      isMeat: rows.some((row) => row.isMeat),
    };
  }

  function packagesOf(
    plan: Record<string, unknown>,
  ): Array<{
    id: string;
    name: string;
    kind: string;
    mealId: string | null;
    weightActualGrams: number | null;
    weightActualStale: boolean;
    items: unknown[];
  }> {
    return (plan.packages ?? []) as never;
  }

  function mealProduct(
    plan: Record<string, unknown>,
    dayIndex: number,
    kind: string,
    name: string,
  ): {
    amount: number;
    allocations: Array<{ packageId: string; amount: number; isElastic: boolean }>;
  } {
    const meals = plan.meals as Array<{
      dayIndex: number;
      kind: string;
      products: Array<{
        name: string;
        amount: number;
        allocations: Array<{
          packageId: string;
          amount: number;
          isElastic: boolean;
        }>;
      }>;
    }>;

    const meal = meals.find((row) => row.dayIndex === dayIndex && row.kind === kind);
    const product = meal?.products.find((row) => row.name === name);

    if (!product) {
      throw new Error(`В приёме ${dayIndex}/${kind} нет продукта ${name}`);
    }

    return product;
  }

  /** Снимок блюда в приёме: id — строка снимка, title — название на момент добавления. */
  function dishSnapshot(
    plan: Record<string, unknown>,
    dayIndex: number,
    kind: string,
    title: string,
  ): {
    id: string;
    sourceDishId: string | null;
    title: string;
    note: string | null;
    ingredients: Array<{
      productId: number;
      name: string;
      unit: string;
      amount: number;
      grams: number;
      isMeat: boolean;
    }>;
  } {
    const meals = plan.meals as Array<{
      dayIndex: number;
      kind: string;
      dishes: Array<{
        id: string;
        sourceDishId: string | null;
        title: string;
        note: string | null;
        ingredients: Array<{
          productId: number;
          name: string;
          unit: string;
          amount: number;
          grams: number;
          isMeat: boolean;
        }>;
      }>;
    }>;

    const meal = meals.find((row) => row.dayIndex === dayIndex && row.kind === kind);
    const dish = meal?.dishes.find((row) => row.title === title);

    if (!dish) {
      throw new Error(`В приёме ${dayIndex}/${kind} нет блюда «${title}»`);
    }

    return dish;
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

    const stamp = Date.now();
    const organizer = await login(`meals-plan-${stamp}@example.com`);
    organizerToken = organizer.token;
    organizerId = organizer.id;

    const member = await login(`meals-plan-member-${stamp}@example.com`);
    memberToken = member.token;
    memberId = member.id;

    const stranger = await login(`meals-plan-stranger-${stamp}@example.com`);
    strangerToken = stranger.token;
    strangerId = stranger.id;

    // Женщина-вегетарианец: мясное на неё не считается.
    await dataSource.query(
      `UPDATE users SET gender = 'f', is_vegetarian = true WHERE id = $1`,
      [memberId],
    );

    objectId = (
      await dataSource.query(
        `INSERT INTO objects (name, type) VALUES ($1, 'вершина') RETURNING id`,
        [objectName],
      )
    )[0].id;

    gramId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams)
         VALUES ($1, 'g', 1) RETURNING id`,
        [gramName],
      )
    )[0].id;

    canId = (
      await dataSource.query(
        `INSERT INTO products (name, unit, weight_per_unit_grams, is_meat)
         VALUES ($1, 'can', 340, true) RETURNING id`,
        [canName],
      )
    )[0].id;

    const trip = await call('post', '/api/trips', organizerToken)
      .send({
        goalObjectId: Number(objectId),
        status: 'decided',
        startsAt: tripDate(10, 7),
        endsAt: tripDate(14, 19),
      })
      .expect(201);
    tripId = trip.body.id as string;

    await assignQuartermaster(tripId, organizerId, organizerToken);

    await call('post', `/api/trips/${tripId}/requests`, organizerToken)
      .send({ direction: 'invite', userId: memberId })
      .expect(201);

    await call(
      'post',
      `/api/trips/${tripId}/requests/${memberId}/accept`,
      memberToken,
    )
      .send({ status: 'going' })
      .expect(200);

    const organizerDish = await call('post', '/api/dishes', organizerToken)
      .send({ title: organizerDishTitle })
      .expect(201);
    organizerDishId = organizerDish.body.id as string;

    await call(
      'post',
      `/api/dishes/${organizerDishId}/ingredients`,
      organizerToken,
    )
      .send({ productId: gramId, amount: 80 })
      .expect(201);

    await call(
      'post',
      `/api/dishes/${organizerDishId}/ingredients`,
      organizerToken,
    )
      .send({ productId: canId, amount: 0.3 })
      .expect(201);

    const memberDish = await call('post', '/api/dishes', memberToken)
      .send({ title: memberDishTitle })
      .expect(201);
    memberDishId = memberDish.body.id as string;

    await call(
      'post',
      `/api/dishes/${memberDishId}/ingredients`,
      memberToken,
    )
      .send({ productId: gramId, amount: 50 })
      .expect(201);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await deleteTrips([tripId, ideaTripId].filter(Boolean));
      await dataSource.query(
        'DELETE FROM dishes WHERE owner_user_id = ANY($1::uuid[])',
        [[organizerId, memberId]],
      );
      await dataSource.query('DELETE FROM products WHERE id = ANY($1::int[])', [
        [gramId, canId],
      ]);
      await dataSource.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [organizerId, memberId, strangerId],
      ]);
      await dataSource.query('DELETE FROM objects WHERE id = $1', [objectId]);
    }
    await app?.close();
  });

  it('читает едоков: пол, вегетарианцы, дни похода', async () => {
    const plan = await readPlan(organizerToken);

    expect(plan.dayCount).toBe(5);
    expect(plan.eaters).toMatchObject({
      total: 2,
      men: 1,
      women: 1,
      vegetarians: 1,
    });
    expect((plan.eaters as { people: unknown[] }).people).toHaveLength(2);
  });

  it('рецепт считается на едоков, мясное — без вегетарианцев', async () => {
    const added = await call(
      'post',
      `/api/trips/${tripId}/meals/1/breakfast/dishes`,
      organizerToken,
    )
      .send({ dishId: organizerDishId })
      .expect(201);

    const plan = added.body as Record<string, unknown>;

    // В приёме — снимок рецепта: свой id, название и состав, а не ссылка.
    const snapshot = dishSnapshot(plan, 1, 'breakfast', organizerDishTitle);
    breakfastDishId = snapshot.id;
    expect(snapshot.sourceDishId).toBe(organizerDishId);
    expect(snapshot.note).toBeNull();
    expect(snapshot.ingredients).toHaveLength(2);
    expect(snapshot.ingredients.map((row) => row.name)).toEqual(
      expect.arrayContaining([gramName, canName]),
    );
    expect(
      snapshot.ingredients.find((row) => row.name === gramName),
    ).toMatchObject({ amount: 160, grams: 160, isMeat: false });
    // Тушёнка — на одного (второй едок вегетарианец): 0,3 × 1 = 0,3 → 1 банка.
    expect(
      snapshot.ingredients.find((row) => row.name === canName),
    ).toMatchObject({ amount: 1, grams: 340, isMeat: true });

    // Крупа — на двоих: 80 × 2 = 160. Тушёнка — на одного: 0,3 × (2−1) → 1.
    expect(productOf(plan, gramName)).toMatchObject({
      recipeAmount: 160,
      amount: 160,
      isMeat: false,
    });
    expect(productOf(plan, canName)).toMatchObject({
      recipeAmount: 1,
      amount: 1,
      isMeat: true,
    });
  });

  it('ручная строка абсолютная и складывается с рецептом', async () => {
    const response = await addLine(1, 'breakfast', gramName, 200).expect(200);

    const plan = response.body as Record<string, unknown>;

    expect(productOf(plan, gramName)).toMatchObject({
      recipeAmount: 160,
      manualAmount: 200,
      amount: 360,
    });
  });

  it('свой продукт заводится в походе и в справочник не попадает', async () => {
    const name = `Трава-${Date.now()}`;

    const response = await addLine(1, 'breakfast', name, 40).expect(200);
    const products = productOf(response.body as Record<string, unknown>, name);
    const createdId = await tripProductId(name);

    expect(products).toMatchObject({ amount: 40, manualAmount: 40 });

    // Продукт похода: справочник о нём не знает.
    const catalog = await call(
      'get',
      `/api/products?search=${encodeURIComponent(name)}`,
      organizerToken,
    ).expect(200);
    expect(catalog.body.products).toEqual([]);

    // Убираем за собой: дальше тест про пустой приём, лишняя строка мешает.
    await call(
      'delete',
      `/api/trips/${tripId}/meals/1/breakfast/lines/${createdId}`,
      organizerToken,
    ).expect(200);
  });

  it('форма приёма: перекус вместо готовки', async () => {
    const response = await call(
      'put',
      `/api/trips/${tripId}/meals/1/breakfast/form`,
      organizerToken,
    )
      .send({ form: 'snack' })
      .expect(200);

    const meals = (response.body as { meals: Array<{ form: string }> }).meals;
    expect(meals[0].form).toBe('snack');
  });

  it('посторонний не видит раскладку', async () => {
    await call('get', `/api/trips/${tripId}/meal-plan`, strangerToken).expect(403);
  });

  it('участник без роли «Питание» читает, но не правит', async () => {
    await readPlan(memberToken);

    await call(
      'post',
      `/api/trips/${tripId}/meals/1/lunch/dishes`,
      memberToken,
    )
      .send({ dishId: memberDishId })
      .expect(403);
  });

  it('завхоз правит, но чужие блюда не ставит', async () => {
    await call(
      'put',
      `/api/trips/${tripId}/participants/${memberId}/roles`,
      organizerToken,
    )
      .send({ roleCodes: ['quartermaster'] })
      .expect(200);

    await call(
      'post',
      `/api/trips/${tripId}/meals/1/lunch/dishes`,
      memberToken,
    )
      .send({ dishId: memberDishId })
      .expect(201);

    // Блюдо участника — его собственное: организатор в раскладку его не ставит.
    await call(
      'post',
      `/api/trips/${tripId}/meals/1/dinner/dishes`,
      organizerToken,
    )
      .send({ dishId: memberDishId })
      .expect(403);
  });

  /**
   * Заказчик 03.11.2026: «общественную раскладку может составлять завхоз
   * с любым статусом готовности, он может быть приглашённым». Право даёт
   * роль, а не участие, поэтому «пока не решил» общий котёл ведёт. Личная
   * еда — наоборот, только у 100% идущего.
   */
  it('завхоз со статусом «пока не решил» ведёт общую раскладку, но не личную', async () => {
    await call('patch', `/api/trips/${tripId}/participants/me`, memberToken)
      .send({ status: 'maybe' })
      .expect(200);

    // Общая раскладка: роль завхоза в силе. Блюдо своё, поэтому 201.
    const added = await call(
      'post',
      `/api/trips/${tripId}/meals/1/dinner/dishes`,
      memberToken,
    )
      .send({ dishId: memberDishId })
      .expect(201);
    // Убираем за собой: следующие проверки считают общий вес. Удаляется
    // снимок — по id рецепта блюдо из приёма уже не убрать.
    const dinnerDishId = dishSnapshot(
      added.body as Record<string, unknown>,
      1,
      'dinner',
      memberDishTitle,
    ).id;
    await call(
      'delete',
      `/api/trips/${tripId}/meals/1/dinner/dishes/${dinnerDishId}`,
      memberToken,
    ).expect(200);

    // Личная еда недоступна: «пока не решил» ещё не едок.
    await call('get', `/api/trips/${tripId}/my-meal-plan`, memberToken).expect(400);
    await call(
      'post',
      `/api/trips/${tripId}/my-meals/1/dinner/lines`,
      memberToken,
    )
      .send({ amount: 1, name: 'e2e-личное-в-пути' })
      .expect(400);

    // Возвращаем статус для следующих проверок.
    await call('patch', `/api/trips/${tripId}/participants/me`, memberToken)
      .send({ status: 'going' })
      .expect(200);
  });

  it('отдельное питание выключает человека из едоков', async () => {
    await call(
      'patch',
      `/api/trips/${tripId}/participants/me`,
      memberToken,
    )
      .send({ status: 'going', eatsSeparately: true })
      .expect(200);

    const plan = await readPlan(organizerToken);

    expect(plan.eaters).toMatchObject({
      total: 1,
      men: 1,
      women: 0,
      vegetarians: 0,
    });

    const people = (plan.eaters as {
      people: Array<{ userId: string; eatsSeparately: boolean }>;
    }).people;
    expect(
      people.find((person) => person.userId === memberId)?.eatsSeparately,
    ).toBe(true);

    // Крупа: 80 (каша) + 50 (салат) на одного = 130 рецептовых
    // и 200 ручных (строка абсолютная) = 330. Тушёнка: 0,3 × 1 → 1 банка.
    expect(productOf(plan, gramName)).toMatchObject({
      recipeAmount: 130,
      manualAmount: 200,
      amount: 330,
    });
    expect(productOf(plan, canName)).toMatchObject({ amount: 1 });
  });

  it('приём без данных исчезает: убрали блюда и строку', async () => {
    await call(
      'delete',
      `/api/trips/${tripId}/meals/1/breakfast/dishes/${breakfastDishId}`,
      organizerToken,
    ).expect(200);

    await call(
      'delete',
      `/api/trips/${tripId}/meals/1/breakfast/lines/${await tripProductId(gramName)}`,
      organizerToken,
    ).expect(200);

    const plan = await readPlan(organizerToken);
    const meals = plan.meals as Array<{ dayIndex: number; kind: string }>;

    expect(
      meals.some((meal) => meal.dayIndex === 1 && meal.kind === 'breakfast'),
    ).toBe(false);
  });

  it('пакет создаётся с именем «Пакет N»', async () => {
    const response = await call(
      'post',
      `/api/trips/${tripId}/meal-packages`,
      organizerToken,
    ).expect(201);

    expect(packagesOf(response.body as Record<string, unknown>).map((row) => row.name)).toContain(
      'Пакет 1',
    );
  });

  it('доли строки: фиксированная часть и эластичное «всё»', async () => {
    const added = await call(
      'post',
      `/api/trips/${tripId}/meals/2/breakfast/dishes`,
      organizerToken,
    )
      .send({ dishId: organizerDishId })
      .expect(201);
    secondBreakfastDishId = dishSnapshot(
      added.body as Record<string, unknown>,
      2,
      'breakfast',
      organizerDishTitle,
    ).id;

    const created = await call(
      'post',
      `/api/trips/${tripId}/meal-packages`,
      organizerToken,
    ).expect(201);
    const packages = packagesOf(created.body as Record<string, unknown>);
    const first = packages.find((row) => row.name === 'Пакет 1')!;
    const second = packages.find((row) => row.name === 'Пакет 2')!;

    const response = await call(
      'put',
      `/api/trips/${tripId}/meals/2/breakfast/allocations/${await tripProductId(gramName)}`,
      organizerToken,
    )
      .send({
        allocations: [
          { packageId: first.id, amount: 50 },
          { packageId: second.id, amount: 0, isElastic: true },
        ],
      })
      .expect(200);

    const gram = mealProduct(response.body as Record<string, unknown>, 2, 'breakfast', gramName);

    // Крупа на второго завтрака: 80 г (организатор ест один, участница — отдельно).
    expect(gram.amount).toBe(80);
    expect(gram.allocations.find((row) => row.packageId === first.id)).toMatchObject({
      amount: 50,
      isElastic: false,
    });
    expect(gram.allocations.find((row) => row.packageId === second.id)).toMatchObject({
      amount: 30,
      isElastic: true,
    });
  });

  it('фактический вес и метка «перевесить»', async () => {
    const plan = await readPlan(organizerToken);
    const first = packagesOf(plan).find((row) => row.name === 'Пакет 1')!;
    const second = packagesOf(plan).find((row) => row.name === 'Пакет 2')!;

    const weighted = await call(
      'patch',
      `/api/trips/${tripId}/meal-packages/${first.id}`,
      organizerToken,
    )
      .send({ weightActualGrams: 500 })
      .expect(200);

    const afterWeight = packagesOf(weighted.body as Record<string, unknown>).find(
      (row) => row.id === first.id,
    )!;
    expect(afterWeight.weightActualGrams).toBe(500);
    expect(afterWeight.weightActualStale).toBe(false);

    // Содержимое поменяли — пакет просит перевесить.
    await call(
      'put',
      `/api/trips/${tripId}/meals/2/breakfast/allocations/${await tripProductId(gramName)}`,
      organizerToken,
    )
      .send({
        allocations: [
          { packageId: first.id, amount: 60 },
          { packageId: second.id, amount: 0, isElastic: true },
        ],
      })
      .expect(200);

    const changed = packagesOf(await readPlan(organizerToken)).find(
      (row) => row.id === first.id,
    )!;
    expect(changed.weightActualStale).toBe(true);

    // А невзвешенного соседа метка не трогает: ему нужен первый вес,
    // а не новый — иначе «требуется перевзвесить» висит на пустом «факте».
    const unweighed = packagesOf(await readPlan(organizerToken)).find(
      (row) => row.id === second.id,
    )!;
    expect(unweighed.weightActualGrams).toBeNull();
    expect(unweighed.weightActualStale).toBe(false);

    const reweighed = await call(
      'patch',
      `/api/trips/${tripId}/meal-packages/${first.id}`,
      organizerToken,
    )
      .send({ weightActualGrams: 600 })
      .expect(200);

    expect(
      packagesOf(reweighed.body as Record<string, unknown>).find(
        (row) => row.id === first.id,
      )!.weightActualStale,
    ).toBe(false);
  });

  it('«всё» снимает остальные доли строки', async () => {
    const plan = await readPlan(organizerToken);
    const second = packagesOf(plan).find((row) => row.name === 'Пакет 2')!;

    // Так это делает интерфейс: выбрав «всё», остальные доли снимаются.
    const response = await call(
      'put',
      `/api/trips/${tripId}/meals/2/breakfast/allocations/${await tripProductId(gramName)}`,
      organizerToken,
    )
      .send({
        allocations: [{ packageId: second.id, amount: 0, isElastic: true }],
      })
      .expect(200);

    const gram = mealProduct(response.body as Record<string, unknown>, 2, 'breakfast', gramName);

    expect(gram.allocations).toHaveLength(1);
    expect(gram.allocations[0]).toMatchObject({
      packageId: second.id,
      amount: 80,
      isElastic: true,
    });
  });

  it('ингредиент рецепта убирается в приёме и возвращается', async () => {
    const excluded = await call(
      'put',
      `/api/trips/${tripId}/meals/2/breakfast/dishes/${secondBreakfastDishId}/exclusions`,
      organizerToken,
    )
      .send({ productIds: [await tripProductId(canName)] })
      .expect(200);

    const plan = excluded.body as {
      meals: Array<{
        dayIndex: number;
        kind: string;
        dishes: Array<{
          id: string;
          sourceDishId: string | null;
          excludedProductIds: number[];
        }>;
        products: Array<{ name: string }>;
      }>;
    };
    const meal = plan.meals.find(
      (row) => row.dayIndex === 2 && row.kind === 'breakfast',
    )!;

    expect(meal.dishes[0].id).toBe(secondBreakfastDishId);
    expect(meal.dishes[0].excludedProductIds).toEqual([await tripProductId(canName)]);
    // Убранный ингредиент исчез из строк приёма.
    expect(meal.products.some((row) => row.name === canName)).toBe(false);

    const restored = await call(
      'put',
      `/api/trips/${tripId}/meals/2/breakfast/dishes/${secondBreakfastDishId}/exclusions`,
      organizerToken,
    )
      .send({ productIds: [] })
      .expect(200);

    const restoredPlan = restored.body as typeof plan;
    const restoredMeal = restoredPlan.meals.find(
      (row) => row.dayIndex === 2 && row.kind === 'breakfast',
    )!;

    expect(restoredMeal.dishes[0].excludedProductIds).toEqual([]);
    expect(restoredMeal.products.some((row) => row.name === canName)).toBe(true);
  });

  it('удаление пакета обнуляет его доли', async () => {
    const plan = await readPlan(organizerToken);
    const second = packagesOf(plan).find((row) => row.name === 'Пакет 2')!;

    const response = await call(
      'delete',
      `/api/trips/${tripId}/meal-packages/${second.id}`,
      organizerToken,
    ).expect(200);

    const gram = mealProduct(response.body as Record<string, unknown>, 2, 'breakfast', gramName);
    expect(gram.allocations).toHaveLength(0);
  });

  it('кулёк приёма: все продукты в пакет с кодом', async () => {
    const added = await call(
      'post',
      `/api/trips/${tripId}/meals/3/breakfast/dishes`,
      organizerToken,
    )
      .send({ dishId: organizerDishId })
      .expect(201);
    thirdBreakfastDishId = dishSnapshot(
      added.body as Record<string, unknown>,
      3,
      'breakfast',
      organizerDishTitle,
    ).id;

    const response = await call(
      'put',
      `/api/trips/${tripId}/meals/3/breakfast/kulek`,
      organizerToken,
    )
      .send({ enabled: true })
      .expect(200);

    const kulek = packagesOf(response.body as Record<string, unknown>).find(
      (row) => row.kind === 'kulek',
    )!;
    expect(kulek.name).toBe('3з');
    expect(kulek.mealId).toBeTruthy();
    // Крупа и тушёнка — оба продукта приёма в кульке.
    expect(kulek.items).toHaveLength(2);

    const off = await call(
      'put',
      `/api/trips/${tripId}/meals/3/breakfast/kulek`,
      organizerToken,
    )
      .send({ enabled: false })
      .expect(200);

    expect(
      packagesOf(off.body as Record<string, unknown>).some((row) => row.kind === 'kulek'),
    ).toBe(false);
  });

  it('посторонний не создаёт пакеты', async () => {
    await call('post', `/api/trips/${tripId}/meal-packages`, strangerToken).expect(403);
  });

  it('чек-лист — проекция раскладки: продукт и «надо»', async () => {
    const checks = await readChecks(organizerToken);
    const gramTripId = await tripProductId(gramName);
    const gram = checks.find((row) => row.productId === gramTripId)!;

    expect(gram.name).toBe(gramName);
    expect(gram.needAmount).toBeGreaterThan(0);
    expect(gram.isBought).toBe(false);
    expect(gram.isOrphaned).toBe(false);
  });

  it('отметку ставит любой участник, без роли «Питание»', async () => {
    // Снимаем роль завхоза: остаётся просто участник.
    await call(
      'put',
      `/api/trips/${tripId}/participants/${memberId}/roles`,
      organizerToken,
    )
      .send({ roleCodes: [] })
      .expect(200);

    const gramTripId = await tripProductId(gramName);
    const response = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${gramTripId}`,
      memberToken,
    )
      .send({ isBought: true, boughtAmount: 600 })
      .expect(200);

    const gram = (response.body.checks as Array<Record<string, unknown>>).find(
      (row) => row.productId === gramTripId,
    )!;
    expect(gram).toMatchObject({ isBought: true, boughtAmount: 600 });
    expect(gram.boughtByName).toBeTruthy();
    // Id купившего в контракте (13.11.2026): по нему экран решает,
    // можно ли снять галочку.
    expect(gram.boughtByUserId).toBe(memberId);
  });

  it('«домашнее» — отдельная отметка, строка остаётся', async () => {
    const response = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${await tripProductId(canName)}`,
      organizerToken,
    )
      .send({ isHome: true })
      .expect(200);

    const canTripId = await tripProductId(canName);
    const can = (response.body.checks as Array<Record<string, unknown>>).find(
      (row) => row.productId === canTripId,
    )!;
    expect(can).toMatchObject({ isHome: true, isOrphaned: false });
    expect(can.needAmount).toBeGreaterThan(0);
  });

  it('продукт ушёл из плана, но куплен — строка остаётся', async () => {
    await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${await tripProductId(canName)}`,
      organizerToken,
    )
      .send({ isBought: true, boughtAmount: 2 })
      .expect(200);

    // Убираем тушёнку из раскладки: блюда дня 2 и дня 3.
    await call(
      'delete',
      `/api/trips/${tripId}/meals/2/breakfast/dishes/${secondBreakfastDishId}`,
      organizerToken,
    ).expect(200);
    await call(
      'delete',
      `/api/trips/${tripId}/meals/3/breakfast/dishes/${thirdBreakfastDishId}`,
      organizerToken,
    ).expect(200);

    const checks = await readChecks(organizerToken);
    const canTripId = await tripProductId(canName);
    const can = checks.find((row) => row.productId === canTripId)!;

    expect(can).toMatchObject({
      isBought: true,
      needAmount: 0,
      isOrphaned: true,
    });
    expect(can.boughtByUserId).toBe(organizerId);
  });

  it('снять «куплено» может только купивший, и осиротевшая строка уходит', async () => {
    const canTripId = await tripProductId(canName);

    // Тушёнку купил организатор — участнику снимать нельзя (13.11.2026).
    const denied = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${canTripId}`,
      memberToken,
    )
      .send({ isBought: false })
      .expect(403);

    expect(String(denied.body.message)).toContain('только тот, кто купил');

    // Купивший снимает — продукта в плане нет, поэтому строка удаляется
    // целиком, а не остаётся пустой отметкой.
    const response = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${canTripId}`,
      organizerToken,
    )
      .send({ isBought: false })
      .expect(200);

    const checks = response.body.checks as Array<Record<string, unknown>>;
    expect(checks.some((row) => row.productId === canTripId)).toBe(false);

    const rows = await dataSource.query(
      'SELECT 1 FROM trip_meal_checks WHERE trip_id = $1 AND product_id = $2',
      [tripId, canTripId],
    );
    expect(rows).toHaveLength(0);
  });

  it('ставит «куплено» любой, снимает — только купивший', async () => {
    const gramTripId = await tripProductId(gramName);

    const bought = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${gramTripId}`,
      memberToken,
    )
      .send({ isBought: true })
      .expect(200);

    const gram = (bought.body.checks as Array<Record<string, unknown>>).find(
      (row) => row.productId === gramTripId,
    )!;
    expect(gram.boughtByUserId).toBe(memberId);

    // Чужую отметку не снять.
    await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${gramTripId}`,
      organizerToken,
    )
      .send({ isBought: false })
      .expect(403);

    // Свою — можно, и строка остаётся: продукт в раскладке есть.
    const cleared = await call(
      'put',
      `/api/trips/${tripId}/meal-checks/${gramTripId}`,
      memberToken,
    )
      .send({ isBought: false })
      .expect(200);

    const row = (cleared.body.checks as Array<Record<string, unknown>>).find(
      (check) => check.productId === gramTripId,
    )!;
    expect(row).toMatchObject({ isBought: false, boughtByUserId: null });
  });

  it('посторонний не видит чек-лист', async () => {
    await call('get', `/api/trips/${tripId}/meal-checks`, strangerToken).expect(403);
  });

  it('у мечты раскладки нет', async () => {
    const idea = await call('post', '/api/trips', organizerToken)
      .send({ goalObjectId: Number(objectId), status: 'idea' })
      .expect(201);
    ideaTripId = idea.body.id as string;

    await call('get', `/api/trips/${ideaTripId}/meal-plan`, organizerToken).expect(409);
    await call('get', `/api/trips/${ideaTripId}/meal-checks`, organizerToken).expect(409);
  });

  it('создание продукта в справочнике убрано: походные — в trip_products', async () => {
    // Старая модель «продукт похода в справочнике» снята: `trip_id` больше
    // нет, поиск смотрит только справочник, а свой продукт заводится
    // ручной строкой приёма и живёт в `trip_products`.
    await call('post', '/api/products', organizerToken)
      .send({ name: 'Экзотика', unit: 'piece', weightPerUnitGrams: 0 })
      .expect(404);
  });


  it('убавка уходит вместе с блюдом: повторно выбранное блюдо с полным весом', async () => {
    // Чистый приём: блюдо организатора (крупа + тушёнка).
    await call('post', `/api/trips/${tripId}/meals/5/lunch/dishes`, organizerToken)
      .send({ dishId: organizerDishId })
      .expect(201);

    const before = await readPlan(organizerToken);
    const lunchDishId = dishSnapshot(before, 5, 'lunch', organizerDishTitle).id;
    expect(mealProduct(before, 5, 'lunch', gramName).amount).toBe(80);

    // Убавляем 20 г — так делает крестик строки на фронте.
    await call(
      'put',
      `/api/trips/${tripId}/meals/5/lunch/lines/${await tripProductId(gramName)}`,
      organizerToken,
    )
      .send({ amount: -20 })
      .expect(200);

    const reduced = await readPlan(organizerToken);
    expect(mealProduct(reduced, 5, 'lunch', gramName).amount).toBe(60);

    // Убрали блюдо и поставили снова — убавка не переживает блюдо.
    await call(
      'delete',
      `/api/trips/${tripId}/meals/5/lunch/dishes/${lunchDishId}`,
      organizerToken,
    ).expect(200);

    const restored = await call(
      'post',
      `/api/trips/${tripId}/meals/5/lunch/dishes`,
      organizerToken,
    )
      .send({ dishId: organizerDishId })
      .expect(201);

    expect(
      mealProduct(restored.body as Record<string, unknown>, 5, 'lunch', gramName)
        .amount,
    ).toBe(80);
  });

  /**
   * Автономное питание: у участника с флагом «питаюсь отдельно» своя еда.
   *
   * На этом отрезке участница (member) уже помечена отдельной и ролей
   * не имеет: общую раскладку она только читает. Её личный слой —
   * отдельный набор приёмов, продуктов, пакетов и отметок, который
   * не видит даже организатор с правом «Питание».
   */
  describe('автономное питание', () => {
    const myProductName = `e2e-личное-${Date.now()}`;
    let myProductId: number;
    let extraDishId: string;

    it('личная раскладка начинается пустой и считается на одного', async () => {
      const plan = await readMyPlan(memberToken);

      expect(plan.meals).toEqual([]);
      expect(plan.packages).toEqual([]);
      expect(plan.eaters).toMatchObject({
        total: 1,
        men: 0,
        women: 1,
        vegetarians: 1,
      });
    });

    it('участник ведёт свою еду, общая раскладка не меняется', async () => {
      const before = await readPlan(organizerToken);

      const response = await call(
        'post',
        `/api/trips/${tripId}/my-meals/1/dinner/lines`,
        memberToken,
      )
        .send({ name: myProductName, amount: 300 })
        .expect(200);

      const meal = (response.body.meals as Array<{
        dayIndex: number;
        kind: string;
        products: Array<{
          productId: number;
          name: string;
          amount: number;
          manualAmount: number;
        }>;
      }>).find((row) => row.dayIndex === 1 && row.kind === 'dinner')!;

      expect(meal.products).toHaveLength(1);
      expect(meal.products[0]).toMatchObject({
        name: myProductName,
        amount: 300,
        manualAmount: 300,
      });
      myProductId = meal.products[0].productId;

      // Общая раскладка от личной строки не дрогнула.
      const after = await readPlan(organizerToken);
      expect(after.meals).toEqual(before.meals);
    });

    it('личная строка не попадает в общий чек-лист, а в своём — есть', async () => {
      const common = await readChecks(organizerToken);
      expect(common.some((row) => row.productId === myProductId)).toBe(false);

      const mine = await readMyChecks(memberToken);
      const row = mine.find((entry) => entry.productId === myProductId)!;
      expect(row).toMatchObject({ name: myProductName, needAmount: 300 });
    });

    it('отметка в личном списке не отмечает общий', async () => {
      const marked = await call(
        'put',
        `/api/trips/${tripId}/my-meal-checks/${myProductId}`,
        memberToken,
      )
        .send({ isBought: true, boughtAmount: 300 })
        .expect(200);

      expect(
        (marked.body.checks as Array<Record<string, unknown>>).find(
          (row) => row.productId === myProductId,
        ),
      ).toMatchObject({ isBought: true, boughtAmount: 300 });

      const common = await readChecks(organizerToken);
      expect(common.some((row) => row.productId === myProductId)).toBe(false);
    });

    it('личный продукт не ставится в общую раскладку', async () => {
      // Завхоз правит общий слой, но чужой личный продукт туда не тянет.
      await call(
        'put',
        `/api/trips/${tripId}/meals/1/dinner/lines/${myProductId}`,
        organizerToken,
      )
        .send({ amount: 100 })
        .expect(400);
    });

    it('общее блюдо из раскладки берётся в личный приём', async () => {
      // Возвращаем блюдо организатора в общую раскладку: оно снова «общее».
      await call(
        'post',
        `/api/trips/${tripId}/meals/4/lunch/dishes`,
        organizerToken,
      )
        .send({ dishId: organizerDishId })
        .expect(201);

      const response = await call(
        'post',
        `/api/trips/${tripId}/my-meals/1/breakfast/dishes`,
        memberToken,
      )
        .send({ dishId: organizerDishId })
        .expect(201);

      const plan = response.body as Record<string, unknown>;
      const snapshot = dishSnapshot(
        plan,
        1,
        'breakfast',
        organizerDishTitle,
      );
      myBreakfastDishId = snapshot.id;
      expect(snapshot.sourceDishId).toBe(organizerDishId);

      const meal = (plan.meals as Array<{
        dayIndex: number;
        kind: string;
        products: Array<{ name: string; amount: number }>;
      }>).find((row) => row.dayIndex === 1 && row.kind === 'breakfast')!;

      // Количества — на одного: 80, а не 80 × 2. Мясного в личной еде
      // вегетарианца нет вовсе: не «0 банок», а ни ингредиента, ни продукта.
      expect(meal.products.find((row) => row.name === gramName)).toMatchObject({
        amount: 80,
      });
      expect(meal.products.some((row) => row.name === canName)).toBe(false);
      expect(snapshot.ingredients.map((row) => row.name)).toEqual([gramName]);
    });

    it('личная еда вегетарианца: мясное не показывается, количество округлено вверх', async () => {
      const plan = await readMyPlan(memberToken);
      const meal = (plan.meals as Array<{
        dayIndex: number;
        kind: string;
        dishes: Array<{
          title: string;
          ingredients: Array<{ name: string; amount: number; isMeat: boolean }>;
        }>;
        products: Array<{ name: string; amount: number; isMeat: boolean }>;
      }>).find((row) => row.dayIndex === 1 && row.kind === 'breakfast')!;

      const dish = meal.dishes.find((row) => row.title === organizerDishTitle)!;
      // Состав — только немясное; 0,3 банки не висит рядом с нулевым итогом.
      expect(dish.ingredients.map((row) => row.name)).toEqual([gramName]);
      expect(dish.ingredients[0]).toMatchObject({ amount: 80, isMeat: false });
      expect(meal.products.some((row) => row.isMeat)).toBe(false);
    });

    it('ингредиент блюда убирается в моём приёме и возвращается', async () => {
      // В личном завтраке стоит общее блюдо: убираем видимую крупу.
      const gramTripId = await tripProductId(gramName);

      const response = await call(
        'put',
        `/api/trips/${tripId}/my-meals/1/breakfast/dishes/${myBreakfastDishId}/exclusions`,
        memberToken,
      )
        .send({ productIds: [gramTripId] })
        .expect(200);

      const meal = (response.body.meals as Array<{
        dayIndex: number;
        kind: string;
        dishes: Array<{
          id: string;
          sourceDishId: string | null;
          excludedProductIds: number[];
        }>;
        products: Array<{ productId: number }>;
      }>).find((row) => row.dayIndex === 1 && row.kind === 'breakfast')!;

      expect(
        meal.dishes.find((row) => row.id === myBreakfastDishId)
          ?.excludedProductIds,
      ).toEqual([gramTripId]);
      expect(meal.products.some((row) => row.productId === gramTripId)).toBe(false);

      // Возврат: продукт снова в моём плане, рецепт не менялся.
      const back = await call(
        'put',
        `/api/trips/${tripId}/my-meals/1/breakfast/dishes/${myBreakfastDishId}/exclusions`,
        memberToken,
      )
        .send({ productIds: [] })
        .expect(200);

      const mealBack = (back.body.meals as Array<{
        dayIndex: number;
        kind: string;
        dishes: Array<{
          id: string;
          sourceDishId: string | null;
          excludedProductIds: number[];
        }>;
        products: Array<{ productId: number }>;
      }>).find((row) => row.dayIndex === 1 && row.kind === 'breakfast')!;

      expect(
        mealBack.dishes.find((row) => row.id === myBreakfastDishId)
          ?.excludedProductIds,
      ).toEqual([]);
      expect(mealBack.products.some((row) => row.productId === gramTripId)).toBe(
        true,
      );
    });


    it('чужое блюдо вне раскладки в личный приём не ставится', async () => {
      const extra = await call('post', '/api/dishes', organizerToken)
        .send({ title: `e2e-лишнее-${Date.now()}` })
        .expect(201);
      extraDishId = extra.body.id as string;

      await call(
        'post',
        `/api/trips/${tripId}/my-meals/2/lunch/dishes`,
        memberToken,
      )
        .send({ dishId: extraDishId })
        .expect(403);
    });


    it('завхоз видит только свою личную еду', async () => {
      const own = await readMyPlan(organizerToken);

      // У организатора своей личной еды нет: чужая к нему не приходит.
      expect(own.meals).toEqual([]);
      expect(await readMyChecks(organizerToken)).toEqual([]);
    });

    it('посторонний не видит личную раскладку', async () => {
      await call('get', `/api/trips/${tripId}/my-meal-plan`, strangerToken).expect(403);
      await call('get', `/api/trips/${tripId}/my-meal-checks`, strangerToken).expect(403);
    });

    it('у мечты личной раскладки нет', async () => {
      await call(
        'get',
        `/api/trips/${ideaTripId}/my-meal-plan`,
        organizerToken,
      ).expect(400);
    });
  });

  it('состав пакетов изменился — пакеты переезжают, снаряжение стоит на месте', async () => {
    /**
     * Заказчик 06.11.2026: «При изменении состава пакетов в Питании нужно
     * перераспределять пакеты в рюкзаках, не трогая снаряжение. Рюкзаки
     * питающихся самостоятельно в этом не участвуют».
     *
     * Здесь участница уже питается отдельно (предыдущий тест), поэтому
     * единственный едок — организатор. Проверяем: общий пакет после правки
     * состава оказывается у него, а назначение вещи похода не изменилось.
     */
    const gearTypeId = (
      await dataSource.query('SELECT id FROM gear_types ORDER BY id LIMIT 1')
    )[0].id;
    const gearItemId = (
      await dataSource.query(
        `INSERT INTO gear_items (owner_user_id, gear_type_id, title, weight_grams)
         VALUES ($1, $2, 'Вещь для проверки пересборки', 2100) RETURNING id`,
        [organizerId, gearTypeId],
      )
    )[0].id;
    const tripGearId = (
      await dataSource.query(
        `INSERT INTO trip_gear (trip_id, gear_item_id, owner_user_id,
                                assigned_user_id, status)
         VALUES ($1, $2, $3, $3, 'approved') RETURNING id`,
        [tripId, gearItemId, organizerId],
      )
    )[0].id;

    // Свой пакет с содержимым: в конце файла у старых пакетов вес уже 0.
    const created = await call(
      'post',
      `/api/trips/${tripId}/meal-packages`,
      organizerToken,
    ).expect(201);
    const ownPackage = (
      packagesOf(created.body as Record<string, unknown>) as unknown as Array<{
        id: string;
        name: string;
      }>
    ).at(-1)!;

    // Кладём в него «всё» из первого приёма с ненулевым продуктом.
    const plan = await readPlan(organizerToken);
    const meals = plan.meals as Array<{
      dayIndex: number;
      kind: string;
      products: Array<{ productId: number; amount: number }>;
    }>;
    const meal = meals.find((row) =>
      row.products.some((product) => product.amount > 0),
    )!;
    const product = meal.products.find((row) => row.amount > 0)!;

    await call(
      'put',
      `/api/trips/${tripId}/meals/${meal.dayIndex}/${meal.kind}/allocations/${product.productId}`,
      organizerToken,
    )
      .send({ allocations: [{ packageId: ownPackage.id, amount: 0, isElastic: true }] })
      .expect(200);

    // Специально ставим пакет «не тому» — отдельному едоку.
    await dataSource.query(
      `UPDATE trip_meal_packages SET assigned_user_id = $1
        WHERE trip_id = $2 AND id = $3`,
      [memberId, tripId, ownPackage.id],
    );

    // Любая правка общего слоя запускает пересборку пакетов.
    await call(
      'patch',
      `/api/trips/${tripId}/meal-packages/${ownPackage.id}`,
      organizerToken,
    )
      .send({ name: `${ownPackage.name} (правка)` })
      .expect(200);

    try {
      const packs = await dataSource.query(
        `SELECT id, assigned_user_id FROM trip_meal_packages
          WHERE trip_id = $1 AND eater_user_id IS NULL AND id = $2`,
        [tripId, ownPackage.id],
      );
      // Общий котёл несёт только тот, кто ест со всеми.
      expect(packs[0].assigned_user_id).toBe(organizerId);

      const gear = await dataSource.query(
        'SELECT assigned_user_id FROM trip_gear WHERE id = $1',
        [tripGearId],
      );
      expect(gear[0].assigned_user_id).toBe(organizerId);
    } finally {
      // За собой: строка похода уходит каскадом с походом, а предмет
      // каталога и строку убираем руками — иначе afterAll не удалит
      // пользователя (FK владельца).
      await dataSource.query('DELETE FROM trip_gear WHERE id = $1', [tripGearId]);
      await dataSource.query('DELETE FROM gear_items WHERE id = $1', [
        gearItemId,
      ]);
    }
  });

  /**
   * Общественная раскладка при смене и уходе завхоза (09.12.2026).
   *
   * Владелец проверил живьём: у похода «Сибиряк» завхоз — приглашённая Анна,
   * и при смене/уходе завхоза общественная раскладка пропадала. В коде
   * уборки участника удаления раскладки нет, поэтому здесь закреплено
   * правило: строки и блюда живут, а количества считаются от числа едоков
   * при чтении — отдельного «граммового» поля в базе нет.
   */
  describe('раскладка при смене и уходе завхоза', () => {
    let caretakerTripId: string;

    beforeAll(async () => {
      const trip = await call('post', '/api/trips', organizerToken)
        .send({
          goalObjectId: Number(objectId),
          status: 'decided',
          startsAt: tripDate(30, 7),
          endsAt: tripDate(34, 19),
        })
        .expect(201);
      caretakerTripId = trip.body.id as string;

      // Состав — напрямую: приглашения проверены в `trips.e2e-spec.ts`.
      await dataSource.query(
        `INSERT INTO trip_participants (trip_id, user_id, status)
         VALUES ($1, $2, 'going'), ($1, $3, 'going')`,
        [caretakerTripId, memberId, strangerId],
      );
    });

    afterAll(async () => {
      if (caretakerTripId) {
        await deleteTrips([caretakerTripId]);
      }
    });

    it('строки на месте после смены завхоза и ухода, количества — от едоков', async () => {
      const planOf = async (): Promise<Record<string, unknown>> =>
        (
          await call(
            'get',
            `/api/trips/${caretakerTripId}/meal-plan`,
            organizerToken,
          ).expect(200)
        ).body as Record<string, unknown>;

      /** Ручная строка в общий слой: её ставит завхоз. */
      const addLine = (token: string) =>
        call(
          'post',
          `/api/trips/${caretakerTripId}/meals/1/breakfast/lines`,
          token,
        ).send({ name: gramName, amount: 120 });

      // Завхоз — участник; он же ставит своё блюдо и ручную строку.
      await call(
        'put',
        `/api/trips/${caretakerTripId}/participants/${memberId}/roles`,
        organizerToken,
      )
        .send({ roleCodes: ['quartermaster'] })
        .expect(200);

      await call(
        'post',
        `/api/trips/${caretakerTripId}/meals/1/breakfast/dishes`,
        memberToken,
      )
        .send({ dishId: memberDishId })
        .expect(201);
      await addLine(memberToken).expect(200);

      const before = await planOf();
      // Едоков трое: рецепт 50 × 3 = 150, ручная строка 120 — итого 270.
      expect(mealProduct(before, 1, 'breakfast', gramName).amount).toBe(270);

      // Смена завхоза: сначала у похода появляется новый завхоз, потом
      // роль уходит у прежнего. Иначе снятие последнего завхоза потребовало
      // бы подтверждения и очистило раскладку (14.12.2026).
      await call(
        'put',
        `/api/trips/${caretakerTripId}/participants/${strangerId}/roles`,
        organizerToken,
      )
        .send({ roleCodes: ['quartermaster'] })
        .expect(200);
      await call(
        'put',
        `/api/trips/${caretakerTripId}/participants/${memberId}/roles`,
        organizerToken,
      )
        .send({ roleCodes: [] })
        .expect(200);

      const afterSwap = await planOf();
      expect(mealProduct(afterSwap, 1, 'breakfast', gramName).amount).toBe(270);
      expect(
        (afterSwap.meals as Array<{ dayIndex: number; kind: string; dishes: unknown[] }>)
          .find((meal) => meal.dayIndex === 1 && meal.kind === 'breakfast')!
          .dishes,
      ).toHaveLength(1);

      // Завхоз уходит из похода: строки и блюдо остаются, едоков двое.
      await call(
        'delete',
        `/api/trips/${caretakerTripId}/participants/${memberId}`,
        organizerToken,
      ).expect(204);

      const afterLeave = await planOf();
      // Рецепт 50 × 2 = 100, ручная строка 120 — итого 220.
      expect(mealProduct(afterLeave, 1, 'breakfast', gramName).amount).toBe(220);

      // В базе ничего не стёрлось: блюдо и строка на месте.
      const rows = (await dataSource.query(
        `SELECT
           (SELECT count(*) FROM trip_meal_dishes d
              JOIN trip_meals m ON m.id = d.meal_id
             WHERE m.trip_id = $1) AS dishes,
           (SELECT count(*) FROM trip_meal_lines l
              JOIN trip_meals m ON m.id = l.meal_id
             WHERE m.trip_id = $1) AS lines`,
        [caretakerTripId],
      )) as Array<{ dishes: string; lines: string }>;
      expect(Number(rows[0].dishes)).toBe(1);
      expect(Number(rows[0].lines)).toBe(1);
    });
  });

  /**
   * Снимок рецепта в приёме (14.12.2026).
   *
   * Решение заказчика: правка и удаление рецепта в кулинарной книге
   * не меняют раскладку — ни текущую, ни прошедшую. Поэтому блюдо в приёме —
   * копия названия, заметки и состава на момент добавления, а `source_dish_id`
   * остаётся только происхождением и обнуляется при удалении книги.
   *
   * Применить исправленный рецепт можно, убрав блюдо из приёма и добавив
   * заново: это новый снимок. Все обращения к блюду в приёме — по id снимка;
   * id рецепта в старом адресе даёт 404.
   */
  describe('снимок рецепта, а не живая ссылка', () => {
    let snapshotTripId: string;
    let recipeId: string;
    let ingredientId: string;
    let recipeTitle: string;
    let editedTitle: string;
    const note = 'варить 5 минут, солить в конце';

    beforeAll(async () => {
      recipeTitle = `e2e-снимок-${Date.now()}`;
      editedTitle = `${recipeTitle} (исправленный)`;

      const dish = await call('post', '/api/dishes', organizerToken)
        .send({ title: recipeTitle })
        .expect(201);
      recipeId = dish.body.id as string;

      // Заметка задаётся правкой: в создании рецепта её нет.
      await call('patch', `/api/dishes/${recipeId}`, organizerToken)
        .send({ note })
        .expect(200);

      const ingredient = await call(
        'post',
        `/api/dishes/${recipeId}/ingredients`,
        organizerToken,
      )
        .send({ productId: gramId, amount: 70 })
        .expect(201);
      ingredientId = ingredient.body.id as string;

      const trip = await call('post', '/api/trips', organizerToken)
        .send({
          goalObjectId: Number(objectId),
          status: 'decided',
          startsAt: tripDate(40, 7),
          endsAt: tripDate(42, 19),
        })
        .expect(201);
      snapshotTripId = trip.body.id as string;

      await assignQuartermaster(snapshotTripId, organizerId, organizerToken);
    });

    afterAll(async () => {
      if (snapshotTripId) {
        await deleteTrips([snapshotTripId]);
      }
      // Рецепт обычно уже удалён проверкой; если тест упал раньше — убираем.
      await dataSource.query('DELETE FROM dishes WHERE id = $1', [recipeId]);
    });

    it('снимок живёт своей жизнью: правка и удаление книги план не меняют', async () => {
      const added = await call(
        'post',
        `/api/trips/${snapshotTripId}/meals/1/breakfast/dishes`,
        organizerToken,
      )
        .send({ dishId: recipeId })
        .expect(201);

      const first = dishSnapshot(
        added.body as Record<string, unknown>,
        1,
        'breakfast',
        recipeTitle,
      );

      // Блюдо в приёме — снимок: свой id, название, заметка и состав.
      expect(first.id).not.toBe(recipeId);
      expect(first.sourceDishId).toBe(recipeId);
      expect(first.title).toBe(recipeTitle);
      expect(first.note).toBe(note);
      expect(first.ingredients).toHaveLength(1);
      expect(first.ingredients[0]).toMatchObject({
        name: gramName,
        amount: 70,
        grams: 70,
        isMeat: false,
      });

      // Правка книги: название, заметка и количество меняются только в ней.
      await call('patch', `/api/dishes/${recipeId}`, organizerToken)
        .send({ title: editedTitle, note: `${note}!` })
        .expect(200);
      await call(
        'patch',
        `/api/dishes/ingredients/${ingredientId}`,
        organizerToken,
      )
        .send({ amount: 90 })
        .expect(200);

      const afterEdit = await readPlanOf(snapshotTripId);
      const unchanged = dishSnapshot(afterEdit, 1, 'breakfast', recipeTitle);

      expect(unchanged.id).toBe(first.id);
      expect(unchanged.title).toBe(recipeTitle);
      expect(unchanged.note).toBe(note);
      expect(unchanged.ingredients[0]).toMatchObject({ amount: 70, grams: 70 });

      // По id рецепта блюдо из приёма не убирается: адресуется снимок.
      await call(
        'delete',
        `/api/trips/${snapshotTripId}/meals/1/breakfast/dishes/${recipeId}`,
        organizerToken,
      ).expect(404);

      // По id снимка — убирается.
      await call(
        'delete',
        `/api/trips/${snapshotTripId}/meals/1/breakfast/dishes/${first.id}`,
        organizerToken,
      ).expect(200);

      // Повторное добавление исправленного рецепта — новый снимок с новыми
      // названием, заметкой и количеством.
      const again = await call(
        'post',
        `/api/trips/${snapshotTripId}/meals/1/breakfast/dishes`,
        organizerToken,
      )
        .send({ dishId: recipeId })
        .expect(201);

      const second = dishSnapshot(
        again.body as Record<string, unknown>,
        1,
        'breakfast',
        editedTitle,
      );

      expect(second.id).not.toBe(first.id);
      expect(second.sourceDishId).toBe(recipeId);
      expect(second.note).toBe(`${note}!`);
      expect(second.ingredients[0]).toMatchObject({ amount: 90, grams: 90 });

      // Удаление рецепта из книги: 204, снимок и план целы, источник обнулён.
      await call('delete', `/api/dishes/${recipeId}`, organizerToken).expect(204);

      const afterDelete = await readPlanOf(snapshotTripId);
      const survivor = dishSnapshot(
        afterDelete,
        1,
        'breakfast',
        editedTitle,
      );

      expect(survivor.id).toBe(second.id);
      expect(survivor.sourceDishId).toBeNull();
      expect(survivor.title).toBe(editedTitle);
      expect(survivor.note).toBe(`${note}!`);
      expect(survivor.ingredients[0]).toMatchObject({ amount: 90, grams: 90 });

      // В базе: источник NULL, состав на месте — каскад не тронул снимок.
      const rows = (await dataSource.query(
        `SELECT "source_dish_id" AS "source", "title"
           FROM "trip_meal_dishes" WHERE "id" = $1`,
        [second.id],
      )) as Array<{ source: string | null; title: string }>;
      expect(rows[0].source).toBeNull();
      expect(rows[0].title).toBe(editedTitle);

      const composition = (await dataSource.query(
        `SELECT count(*)::int AS "count"
           FROM "trip_meal_dish_ingredients" WHERE "meal_dish_id" = $1`,
        [second.id],
      )) as Array<{ count: number }>;
      expect(composition[0].count).toBe(1);
    });
  });

  /**
   * Уведомления «Питания» (часть 4, 26.11.2026).
   *
   * Свой поход: у основного другие проверки считают едоков и веса, и третий
   * идущий участник сломал бы их ожидания. Здесь проверяется не раскладка,
   * а то, что она порождает: `meals_layout` (§3.13), `meals_purchase` (§3.14),
   * выбор покупателя и системная строка в чате питания.
   */
  describe('уведомления: раскладка и закупка', () => {
    interface CardRow {
      id: string;
      recipient_user_id: string;
      kind: string;
      title: string;
      announce: string;
      body: string;
      dedup_key: string;
      updated_at: Date;
    }

    let notifyTripId: string;
    let buyerName: string;
    let purchaseProductId: number;

    const cardsOf = async (kind: string): Promise<CardRow[]> =>
      (await dataSource.query(
        `SELECT "id", "recipient_user_id", "kind", "title", "announce",
                "body", "dedup_key", "updated_at"
           FROM "notifications"
          WHERE "trip_id" = $1 AND "kind" = $2
          ORDER BY "recipient_user_id"`,
        [notifyTripId, kind],
      )) as CardRow[];

    const recipientsOf = (rows: CardRow[]): string[] =>
      rows.map((row) => row.recipient_user_id).sort();

    const mealChat = async (): Promise<
      Array<{ body: string; sender_id: string | null }>
    > =>
      (await dataSource.query(
        `SELECT m."body", m."sender_id"
           FROM "messages" m
           JOIN "conversations" c ON c."id" = m."conversation_id"
          WHERE c."trip_id" = $1 AND c."kind" = 'trip_meals'
          ORDER BY m."id" ASC`,
        [notifyTripId],
      )) as Array<{ body: string; sender_id: string | null }>;

    beforeAll(async () => {
      const trip = await call('post', '/api/trips', organizerToken)
        .send({
          goalObjectId: Number(objectId),
          status: 'decided',
          startsAt: tripDate(20, 7),
          endsAt: tripDate(24, 19),
        })
        .expect(201);
      notifyTripId = trip.body.id as string;

      await assignQuartermaster(notifyTripId, organizerId, organizerToken);

      // Назначение завхоза пишет системную строку в чат «Питание» —
      // для проверки закупки он должен быть пустым.
      await dataSource.query(
        `DELETE FROM messages
          WHERE conversation_id IN (
            SELECT id FROM conversations
             WHERE trip_id = $1 AND kind = 'trip_meals'
          )`,
        [notifyTripId],
      );

      // Состав — напрямую: приглашения проверены в `trips.e2e-spec.ts`.
      // Организатора сервер посадил сам при создании похода.
      await dataSource.query(
        `INSERT INTO trip_participants (trip_id, user_id, status)
         VALUES ($1, $2, 'going'), ($1, $3, 'going')`,
        [notifyTripId, memberId, strangerId],
      );

      // Имя покупателя в текстах — из профиля, а не из адреса почты.
      const names = (await dataSource.query(
        `SELECT "id", "display_name" AS "name" FROM "users"
          WHERE "id" = ANY($1::uuid[])`,
        [[organizerId, memberId, strangerId]],
      )) as Array<{ id: string; name: string }>;
      buyerName = names.find((row) => row.id === memberId)!.name;

      // Строка в приём — она же первая правка раскладки (`mutate`).
      await call(
        'post',
        `/api/trips/${notifyTripId}/meals/1/breakfast/lines`,
        organizerToken,
      )
        .send({ name: `e2e-закупка-${Date.now()}`, amount: 100 })
        .expect(200);

      const checks = await call(
        'get',
        `/api/trips/${notifyTripId}/meal-checks`,
        organizerToken,
      ).expect(200);
      purchaseProductId = (
        checks.body.checks as Array<{ productId: number; name: string }>
      ).find((row) => row.name.startsWith('e2e-закупка-'))!.productId;
    });

    afterAll(async () => {
      if (notifyTripId) {
        await deleteTrips([notifyTripId]);
      }
    });

    it('правка раскладки — карточка составу без автора, одна на поход', async () => {
      const first = await cardsOf('meals_layout');

      expect(recipientsOf(first)).toEqual([memberId, strangerId].sort());
      expect(first[0].dedup_key).toBe(`meals_layout:${notifyTripId}`);
      expect(first[0].title).toBe('Раскладка');
      expect(first[0].body).toContain('раскладку');

      const before = first[0].updated_at;
      const beforeId = first[0].id;

      // Вторая правка того же вечера обновляет карточку, а не заводит новую.
      await call(
        'post',
        `/api/trips/${notifyTripId}/meals/1/lunch/lines`,
        organizerToken,
      )
        .send({ name: `e2e-закупка-2-${Date.now()}`, amount: 50 })
        .expect(200);

      const second = await cardsOf('meals_layout');
      expect(second).toHaveLength(2);
      expect(second[0].id).toBe(beforeId);
      expect(new Date(second[0].updated_at).getTime()).toBeGreaterThan(
        new Date(before).getTime(),
      );
    });

    it('личный список карточку раскладки не даёт', async () => {
      const before = await cardsOf('meals_layout');

      await call(
        'post',
        `/api/trips/${notifyTripId}/my-meals/1/breakfast/lines`,
        memberToken,
      )
        .send({ name: `e2e-личное-${Date.now()}`, amount: 30 })
        .expect(200);

      const after = await cardsOf('meals_layout');
      expect(after).toHaveLength(before.length);
      expect(after[0].updated_at).toEqual(before[0].updated_at);
    });

    it('отметка «куплено» — карточка, выбор покупателя и строка в чате', async () => {
      const mark = (buyerUserId: string) =>
        call(
          'put',
          `/api/trips/${notifyTripId}/meal-checks/${purchaseProductId}`,
          organizerToken,
        ).send({ isBought: true, boughtByUserId: buyerUserId });

      // Покупателя выбирают: галочку ставит организатор, купил — участник.
      const marked = await mark(memberId).expect(200);
      const row = (
        marked.body.checks as Array<{
          productId: number;
          boughtByUserId: string | null;
          boughtByName: string | null;
        }>
      ).find((check) => check.productId === purchaseProductId)!;

      expect(row.boughtByUserId).toBe(memberId);
      expect(row.boughtByName).toBe(buyerName);

      /**
       * Получатели: состав без покупателя и без автора отметки. Здесь это
       * один третий участник — ни организатор, ни покупатель карточку
       * не получают (§3.14, §4.3).
       */
      const cards = await cardsOf('meals_purchase');
      expect(recipientsOf(cards)).toEqual([strangerId]);
      expect(cards[0].dedup_key).toBe(
        `meals_purchase:${notifyTripId}:${memberId}`,
      );
      expect(cards[0].announce).toBe(buyerName);
      // Пол покупателя — из профиля (у участника в этом наборе женский).
      expect(cards[0].body).toBe(`${buyerName} закупила общие продукты`);

      // В чат питания — системная строка от имени покупателя.
      const chat = await mealChat();
      expect(chat).toHaveLength(1);
      expect(chat[0].sender_id).toBeNull();
      expect(chat[0].body).toBe(`${buyerName} закупила продукты`);

      // Повторная отметка того же покупателя не плодит ни карточек, ни строк.
      await mark(memberId).expect(200);
      expect(await cardsOf('meals_purchase')).toHaveLength(1);
      expect(await mealChat()).toHaveLength(1);
    });

    it('покупателем можно указать только участника похода', async () => {
      const outsider = (
        await dataSource.query(
          `INSERT INTO users (display_name) VALUES ('Посторонний t4')
           RETURNING id`,
        )
      )[0].id as string;

      try {
        await call(
          'put',
          `/api/trips/${notifyTripId}/meal-checks/${purchaseProductId}`,
          organizerToken,
        )
          .send({ isBought: true, boughtByUserId: outsider })
          .expect(400);
      } finally {
        await dataSource.query('DELETE FROM users WHERE id = $1', [outsider]);
      }
    });
  });
});

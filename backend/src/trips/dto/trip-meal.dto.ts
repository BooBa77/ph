import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  NotEquals,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type { ProductUnit } from '../../meals/meal.types';
import { PRODUCT_UNITS } from '../../meals/meal.types';
import type { UserGender } from '../../users/gender.types';
import { USER_GENDERS } from '../../users/gender.types';
import {
  TRIP_MEAL_FORMS,
  TRIP_MEAL_KINDS,
  TRIP_MEAL_PACKAGE_KINDS,
  type TripMealForm,
  type TripMealKind,
  type TripMealPackageKind,
} from '../trip.types';

/** Ингредиент блюда в раскладке — количество в приёме. */
export class TripMealIngredientDto {
  @ApiProperty({ description: 'Id продукта похода', example: 7 })
  productId: number;

  @ApiProperty({ description: 'Название продукта', example: 'Крупа гречневая' })
  name: string;

  @ApiProperty({ description: 'Единица продукта', enum: PRODUCT_UNITS })
  unit: ProductUnit;

  @ApiProperty({
    description:
      'Количество в приёме: ceil(рецепт × едоков), мясное — без вегетарианцев',
    example: 160,
  })
  amount: number;

  @ApiProperty({
    description: 'Вес в приёме: количество × вес единицы продукта похода',
    example: 160,
  })
  grams: number;

  @ApiProperty({
    description: 'Мясной ингредиент: считается без вегетарианцев',
    example: false,
  })
  isMeat: boolean;
}

/**
 * Блюдо в приёме — снимок рецепта на человека (14.12.2026).
 *
 * `id` — строка снимка, а не рецепта: по нему блюдо убирают из приёма
 * и правят исключения. Правка и удаление рецепта в книге снимок
 * не меняют.
 */
export class TripMealDishDto {
  @ApiProperty({ description: 'Id снимка блюда в приёме', example: '12' })
  id: string;

  /**
   * Откуда пришёл рецепт. `null` — блюдо удалили из книги, снимок живёт
   * своей жизнью. Нужен интерфейсу: по нему личная еда предлагает «взять
   * общее блюдо из раскладки» (добавление в личный слой адресуется id
   * рецепта) и понимает, что рецепт уже стоит в приёме.
   */
  @ApiProperty({
    description: 'Id рецепта в книге, если он ещё есть; null — рецепт удалён',
    nullable: true,
    example: '4',
  })
  sourceDishId: string | null;

  @ApiProperty({ description: 'Название блюда', example: 'Гречка с тушёнкой' })
  title: string;

  @ApiProperty({
    description: 'Заметка из рецепта (как готовить)',
    nullable: true,
    example: 'варить 15 минут',
  })
  note: string | null;

  @ApiProperty({ description: 'Состав на одного', type: [TripMealIngredientDto] })
  ingredients: TripMealIngredientDto[];

  @ApiProperty({
    description: 'Ингредиенты, убранные в этом приёме (рецепт не меняется)',
    type: [Number],
    example: [12],
  })
  excludedProductIds: number[];
}

/** Тело `PUT .../meals/:day/:kind/dishes/:mealDishId/exclusions`. */
export class SetDishExclusionsDto {
  @ApiProperty({
    description: 'Продукты, которые убрать из блюда в этом приёме. Пусто — вернуть все',
    type: [Number],
    example: [12],
  })
  @IsArray({ message: 'Исключения должны быть списком продуктов' })
  @ArrayMaxSize(100, { message: 'Слишком много исключений' })
  @IsInt({ each: true, message: 'Продукт должен быть id из справочника' })
  @Min(1, { each: true, message: 'Продукт должен быть id из справочника' })
  productIds: number[];
}

/** Доля строки раскладки в пакете. */
export class TripMealAllocationDto {
  @ApiProperty({ description: 'Id пакета', example: '2' })
  packageId: string;

  @ApiProperty({
    description: 'Сколько положили. У эластичной «всё» — остаток',
    example: 400,
  })
  amount: number;

  @ApiProperty({
    description: 'Эластичная «всё»: забирает остаток и следует за количеством',
    example: false,
  })
  isElastic: boolean;
}

/** Строка раскладки: продукт в приёме, рецептовая и ручная части. */
export class TripMealProductDto {
  @ApiProperty({ description: 'Id продукта', example: 7 })
  productId: number;

  @ApiProperty({ description: 'Название', example: 'Крупа гречневая' })
  name: string;

  @ApiProperty({ description: 'Единица', enum: PRODUCT_UNITS })
  unit: ProductUnit;

  @ApiProperty({ description: 'Вес единицы, граммы', example: 1 })
  weightPerUnitGrams: number;

  @ApiProperty({
    description:
      'Сколько дали рецепты: ceil(рецепт × едоков) по каждому ингредиенту; мясное — без вегетарианцев',
    example: 480,
  })
  recipeAmount: number;

  @ApiProperty({ description: 'Сколько добавили рукой', example: 120 })
  manualAmount: number;

  @ApiProperty({ description: 'Итого в приёме', example: 600 })
  amount: number;

  @ApiProperty({
    description: 'Мясное: в подписи будет «на 4 из 6»',
    example: false,
  })
  isMeat: boolean;

  @ApiProperty({
    description: 'Из каких блюд пришло',
    type: [String],
    example: ['Гречка с тушёнкой'],
  })
  fromDishes: string[];

  @ApiProperty({ description: 'Доли по пакетам', type: [TripMealAllocationDto] })
  allocations: TripMealAllocationDto[];
}

/** Приём пищи с блюдами и строками. */
export class TripMealDto {
  @ApiProperty({ description: 'Id приёма', example: '3' })
  id: string;

  @ApiProperty({ description: 'Номер дня от начала', example: 1 })
  dayIndex: number;

  @ApiProperty({ description: 'Приём', enum: TRIP_MEAL_KINDS })
  kind: TripMealKind;

  @ApiProperty({ description: 'Форма: готовка или перекус', enum: TRIP_MEAL_FORMS })
  form: TripMealForm;

  @ApiProperty({ description: 'Блюда', type: [TripMealDishDto] })
  dishes: TripMealDishDto[];

  @ApiProperty({ description: 'Строки по продуктам', type: [TripMealProductDto] })
  products: TripMealProductDto[];

  @ApiProperty({ description: 'Вес приёма, граммы', example: 1180 })
  weightGrams: number;
}

/** Едок: идущий участник с диетическими пометками. */
export class TripEaterDto {
  @ApiProperty({ description: 'Id пользователя' })
  userId: string;

  @ApiProperty({ description: 'Имя', example: 'Ваня' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка', nullable: true })
  avatarUrl: string | null;

  @ApiProperty({ description: 'Пол', enum: USER_GENDERS })
  gender: UserGender;

  @ApiProperty({ description: 'Вегетарианец', example: false })
  isVegetarian: boolean;

  @ApiProperty({
    description:
      'Человек без аккаунта: его питание отмечает участник похода, а не он сам',
    example: false,
  })
  isVirtual: boolean;

  @ApiProperty({ description: 'Аллергии, текст из профиля', nullable: true })
  allergies: string | null;

  @ApiProperty({
    description: 'Питается отдельно: не едок, пакеты еды не назначаются',
    example: false,
  })
  eatsSeparately: boolean;
}

/** Едоки похода: счётчики и люди. */
export class TripEatersDto {
  @ApiProperty({ description: 'Едоков всего (без отдельного питания)', example: 6 })
  total: number;

  @ApiProperty({ description: 'Мужчин среди едоков', example: 4 })
  men: number;

  @ApiProperty({ description: 'Женщин среди едоков', example: 2 })
  women: number;

  @ApiProperty({ description: 'Вегетарианцев среди едоков', example: 1 })
  vegetarians: number;

  @ApiProperty({
    description: 'Идущие участники с пометками — включая тех, кто ест отдельно',
    type: [TripEaterDto],
  })
  people: TripEaterDto[];
}

/** Строка пакета: что из какого приёма в него упаковали. */
export class TripMealPackageItemDto {
  @ApiProperty({ description: 'Id приёма', example: '3' })
  mealId: string;

  @ApiProperty({ description: 'День', example: 1 })
  dayIndex: number;

  @ApiProperty({ description: 'Приём', enum: TRIP_MEAL_KINDS })
  kind: TripMealKind;

  @ApiProperty({ description: 'Id продукта', example: 7 })
  productId: number;

  @ApiProperty({ description: 'Название', example: 'Крупа гречневая' })
  name: string;

  @ApiProperty({ description: 'Количество', example: 400 })
  amount: number;

  @ApiProperty({ description: 'Эластичная «всё»', example: false })
  isElastic: boolean;

  @ApiProperty({ description: 'Вес строки, граммы', example: 400 })
  weightGrams: number;
}

/** Пакет фасовки. */
export class TripMealPackageDto {
  @ApiProperty({ description: 'Id пакета', example: '2' })
  id: string;

  @ApiProperty({ description: 'Имя', example: 'Пакет 2' })
  name: string;

  @ApiProperty({ description: 'Вид', enum: TRIP_MEAL_PACKAGE_KINDS })
  kind: TripMealPackageKind;

  @ApiProperty({ description: 'Приём для кулёка', nullable: true })
  mealId: string | null;

  @ApiProperty({ description: 'Фактический вес, граммы', nullable: true })
  weightActualGrams: number | null;

  @ApiProperty({ description: 'Содержимое менялось после взвешивания' })
  weightActualStale: boolean;

  /**
   * Кто несёт пакет (06.11.2026). «Кто едет» — третья колонка таблицы
   * фасовки (`docs/ph/meals.md` §5.1), и назначается она в «Снаряжении»:
   * там весь груз похода, и пакет — такая же единица, как палатка.
   * `null` — не распределён; у личных пакетов сюда не смотрим — свою еду
   * человек несёт сам.
   */
  @ApiProperty({
    description: 'Кто несёт пакет. null — не распределён',
    nullable: true,
    example: '1f0f5a52-6a55-4f4e-9f56-2f4b0b3f5a11',
  })
  assignedUserId: string | null;

  @ApiProperty({ description: 'Расчётный вес, граммы', example: 3200 })
  weightEstimatedGrams: number;

  @ApiProperty({ description: 'Содержимое', type: [TripMealPackageItemDto] })
  items: TripMealPackageItemDto[];
}

/**
 * Скрытый на краю похода приём публичного слоя (14.12.2026).
 *
 * Завтрак и обед стартового дня скрываются, если их время раньше старта;
 * на выездном дне приём скрыт, если его время позже конца. Данные в базе
 * остаются, но в план, итоги и покупки приём не входит. `hasData` — в нём
 * что-то было; тогда у дня показывается компактная пометка.
 */
export class TripHiddenMealDto {
  @ApiProperty({ description: 'День', example: 1 })
  dayIndex: number;

  @ApiProperty({ description: 'Приём', enum: TRIP_MEAL_KINDS })
  kind: TripMealKind;

  @ApiProperty({ description: 'В скрытом приёме есть данные', example: true })
  hasData: boolean;
}

/** Раскладка и фасовка похода целиком. */
export class TripMealPlanDto {
  @ApiProperty({ description: 'Сколько дней в походе', example: 5 })
  dayCount: number;

  @ApiProperty({ description: 'Едоки', type: TripEatersDto })
  eaters: TripEatersDto;

  @ApiProperty({ description: 'Приёмы с данными', type: [TripMealDto] })
  meals: TripMealDto[];

  @ApiProperty({ description: 'Пакеты', type: [TripMealPackageDto] })
  packages: TripMealPackageDto[];

  /**
   * Назначен ли в походе завхоз (роль `quartermaster`). Пока никого нет,
   * публичный слой не отдаётся: едоки пусты, приёмов и пакетов нет.
   */
  @ApiProperty({ description: 'В походе есть завхоз' })
  quartermasterAssigned: boolean;

  /** Смотрящий может назначить завхоза: организатор или соорганизатор. */
  @ApiProperty({ description: 'Смотрящий может назначить завхоза' })
  canAssignQuartermaster: boolean;

  @ApiProperty({
    description: 'Скрытые на краях похода приёмы публичного слоя',
    type: [TripHiddenMealDto],
  })
  hiddenMeals: TripHiddenMealDto[];
}

/** Тело `PUT /api/trips/:id/meals/:day/:kind/form`. */
export class SetMealFormDto {
  @ApiProperty({ description: 'Готовка или перекус', enum: TRIP_MEAL_FORMS })
  @IsIn(TRIP_MEAL_FORMS, { message: 'Форма приёма — «готовка» или «перекус»' })
  form: TripMealForm;
}

/** Тело `POST /api/trips/:id/meals/:day/:kind/dishes`. */
export class AddMealDishDto {
  @ApiProperty({ description: 'Id блюда из кулинарной книги', example: '4' })
  @IsString({ message: 'Блюдо должно быть id' })
  @Matches(/^\d+$/, { message: 'Блюдо должно быть id' })
  dishId: string;
}

/**
 * Тело `POST /api/trips/:id/meals/:day/:kind/lines`.
 *
 * Либо `catalogProductId` (продукт справочника копируется в поход), либо
 * `name` (свой продукт этого похода). Ссылки на справочник в плане нет.
 */
export class AddMealLineDto {
  @ApiProperty({ description: 'Количество', example: 1 })
  @IsInt({ message: 'Количество — целое число' })
  @Min(1, { message: 'Количество должно быть больше нуля' })
  amount: number;

  @ApiProperty({
    description: 'Название своего продукта похода',
    required: false,
    example: 'Трава',
  })
  @IsOptional()
  @IsString({ message: 'Название продукта — строка' })
  @MaxLength(120, { message: 'Название длиннее 120 символов' })
  name?: string;

  @ApiProperty({
    description: 'Id продукта справочника: скопировать в поход',
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'Id продукта — целое число' })
  @Min(1)
  catalogProductId?: number;

  @ApiProperty({
    description: 'Единица своего продукта',
    required: false,
    enum: PRODUCT_UNITS,
  })
  @IsOptional()
  @IsIn(PRODUCT_UNITS, { message: 'Такой единицы нет в справочнике' })
  unit?: ProductUnit;

  @ApiProperty({
    description: 'Вес единицы своего продукта, граммы',
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'Вес единицы — целое число грамм' })
  @Min(0, { message: 'Вес единицы не может быть отрицательным' })
  weightPerUnitGrams?: number;
}

/** Тело `PUT /api/trips/:id/meals/:day/:kind/lines/:productId`. */
export class SetMealLineDto {
  @ApiProperty({
    description: 'Количество: плюс — добавили, минус — убрали',
    example: 600,
  })
  @IsInt({ message: 'Количество должно быть целым числом единиц' })
  @NotEquals(0, { message: 'Количество не может быть нулём' })
  amount: number;
}

/** Тело `PATCH /api/trips/:id/meal-packages/:packageId`. */
export class UpdateMealPackageDto {
  @ApiProperty({
    description: 'Имя пакета. Не задано — не трогаем',
    required: false,
    maxLength: 60,
  })
  @IsOptional()
  @IsString({ message: 'Имя пакета должно быть строкой' })
  @MaxLength(60, { message: 'Имя пакета не должно превышать 60 символов' })
  name?: string;

  @ApiProperty({
    description:
      'Фактический вес, граммы. null — сбросить взвешивание; не задано — не трогаем',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsInt({ message: 'Вес должен быть целым числом граммов' })
  @Min(1, { message: 'Вес должен быть больше нуля' })
  weightActualGrams?: number | null;
}

/** Одна доля строки раскладки в пакете. */
export class MealAllocationInputDto {
  @ApiProperty({ description: 'Id пакета', example: '2' })
  @IsString({ message: 'Пакет должен быть id' })
  @Matches(/^\d+$/, { message: 'Пакет должен быть id' })
  packageId: string;

  @ApiProperty({
    description: 'Количество. Для «всё» не важно — остаток считается сам',
    example: 400,
  })
  @IsInt({ message: 'Количество должно быть целым числом' })
  @Min(0, { message: 'Количество не может быть отрицательным' })
  amount: number;

  @ApiProperty({
    description: 'Эластичная «всё»: забирает остаток и следует за количеством',
    required: false,
    example: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Флаг «всё» должен быть true или false' })
  isElastic?: boolean;
}

/** Тело `PUT /api/trips/:id/meals/:day/:kind/allocations/:productId`. */
export class SetMealAllocationsDto {
  @ApiProperty({
    description:
      'Доли строки целиком: список заменяет прежние. Пустой — снять все',
    type: [MealAllocationInputDto],
  })
  @IsArray({ message: 'Доли должны быть списком' })
  @ArrayMaxSize(50, { message: 'Слишком много долей' })
  @ValidateNested({ each: true })
  @Type(() => MealAllocationInputDto)
  allocations: MealAllocationInputDto[];
}

/** Тело `PUT /api/trips/:id/meals/:day/:kind/kulek`. */
export class SetMealKulekDto {
  @ApiProperty({
    description: 'Включить кулёк приёма (true) или выключить (false)',
    example: true,
  })
  @IsBoolean({ message: 'Кулёк — true или false' })
  enabled: boolean;
}

// ─────────────────────── чек-лист покупок ───────────────────────

/** Строка чек-листа: продукт раскладки и его отметки. */
export class TripMealCheckDto {
  @ApiProperty({ description: 'Id продукта', example: 7 })
  productId: number;

  @ApiProperty({ description: 'Название', example: 'Крупа гречневая' })
  name: string;

  @ApiProperty({ description: 'Единица', enum: PRODUCT_UNITS })
  unit: ProductUnit;

  @ApiProperty({ description: 'Вес единицы, граммы', example: 1 })
  weightPerUnitGrams: number;

  @ApiProperty({ description: 'Сколько надо по раскладке', example: 600 })
  needAmount: number;

  @ApiProperty({ description: 'Сколько это в граммах', example: 600 })
  needGrams: number;

  @ApiProperty({ description: 'Куплено', example: false })
  isBought: boolean;

  @ApiProperty({
    description: 'Домашнее: покупать не нужно, но строка остаётся',
    example: false,
  })
  isHome: boolean;

  @ApiProperty({
    description: 'Сколько куплено фактически',
    nullable: true,
    example: 600,
  })
  boughtAmount: number | null;

  @ApiProperty({ description: 'Кто отметил покупку', nullable: true })
  boughtByName: string | null;

  @ApiProperty({
    description:
      'Id того, кто отметил покупку: снять галочку может только он (13.11.2026)',
    nullable: true,
  })
  boughtByUserId: string | null;

  @ApiProperty({ description: 'Когда отметили', nullable: true })
  boughtAt: string | null;

  @ApiProperty({
    description: 'Продукт ушёл из раскладки, но куплен — строка осталась',
    example: false,
  })
  isOrphaned: boolean;
}

export class TripMealCheckListDto {
  @ApiProperty({ description: 'Чек-лист', type: [TripMealCheckDto] })
  checks: TripMealCheckDto[];
}

/** Тело `PUT /api/trips/:id/meal-checks/:productId`. */
export class UpdateMealCheckDto {
  @ApiProperty({
    description: 'Куплено. Не задано — не трогаем',
    required: false,
    example: true,
  })
  @IsOptional()
  @IsBoolean({ message: 'Отметка «куплено» — true или false' })
  isBought?: boolean;

  @ApiProperty({
    description: 'Домашнее. Не задано — не трогаем',
    required: false,
    example: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Отметка «домашнее» — true или false' })
  isHome?: boolean;

  @ApiProperty({
    description: 'Сколько куплено фактически. null — сбросить',
    required: false,
    nullable: true,
    example: 600,
  })
  @IsOptional()
  @IsInt({ message: 'Купленное количество — целое число' })
  @Min(0, { message: 'Купленное количество не может быть отрицательным' })
  boughtAmount?: number | null;

  /**
   * Кого записать покупателем (26.11.2026, §5.9 `meals.md`).
   *
   * По умолчанию — текущий аккаунт. Модалка «Список общих продуктов» даёт
   * выбрать любого участника похода, включая виртуального: закупают всей
   * группой, а отмечает один. Сервер проверяет, что это участник этого
   * похода, и пишет его в `bought_by`; снять отметку тогда сможет он сам,
   * а для виртуального — его ведущий.
   */
  @ApiProperty({
    description:
      'Кто купил: участник похода, по умолчанию — текущий аккаунт',
    required: false,
    example: '9bd2e553-4321-4877-a6ab-71b991d942b1',
  })
  @IsOptional()
  @IsUUID('4', { message: 'Покупатель — id участника' })
  boughtByUserId?: string;
}

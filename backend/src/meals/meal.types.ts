/**
 * Справочные значения домена питания.
 *
 * Один список нужен entity (CHECK), DTO (`@IsIn`) и Swagger (`enum`).
 * Русские подписи единиц живут на фронте: «г», «шт», «банка», «упаковка».
 */

/**
 * Единица продукта.
 *
 * - `g` — граммы: крупа, сахар, соль, сыр. Количество в блюде — граммы,
 *   вес единицы 1;
 * - `piece` — штука: шоколадка, батон;
 * - `can` — банка: тушёнка, сгущёнка;
 * - `pack` — упаковка: чай, специи, кисель.
 *
 * Одна единица на продукт, а не «сколько в чём удобно»: раскладка считает
 * вес, а не переводит единицы, и два разных количества одного продукта
 * в одном блюде сломали бы и сумму, и список для магазина.
 */
export const PRODUCT_UNITS = ['g', 'piece', 'can', 'pack'] as const;

export type ProductUnit = (typeof PRODUCT_UNITS)[number];

/**
 * Категория продукта для админки (14.12.2026, миграция 134).
 *
 * Заказчик: «сгруппируй в сворачиваемые секции продукты в админке —
 * крупы, мясное, сыр, рыбное, овощи и т.д.». Категория — свойство продукта,
 * а не догадка по названию: иначе новый продукт «Киноа» не попал бы
 * в «Крупы», а переименование ломало бы раскладку.
 *
 * Порядок массива — порядок секций в админке. `other` — категория
 * по умолчанию и последняя секция, как «Прочее» в книге.
 */
export const PRODUCT_CATEGORIES = [
  'grain',
  'meat',
  'fish',
  'dairy',
  'bakery',
  'vegetable',
  'sweet',
  'drink',
  'spice',
  'other',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

/** Названия категорий: используются в Swagger и в ответах админки. */
export const PRODUCT_CATEGORY_NAMES: Record<ProductCategory, string> = {
  grain: 'Крупы и макароны',
  meat: 'Мясное',
  fish: 'Рыбное',
  dairy: 'Молочное и сыр',
  bakery: 'Хлеб и выпечка',
  vegetable: 'Овощи',
  sweet: 'Сладкое',
  drink: 'Напитки',
  spice: 'Приправы и масло',
  other: 'Прочее',
};

/**
 * Системные группы кулинарной книги (решение заказчика 14.12.2026).
 *
 * Один уровень: у каждого человека эти пять разделов есть всегда, их нельзя
 * переименовать, удалить или переставить. Личные группы стоят между
 * «Напитки» и «Прочее», «Прочее» всегда последнее — это задано `sort_order`
 * (`OTHER_GROUP_SORT`), а не отдельным полем.
 *
 * `other` — группа по умолчанию и приёмник блюд при удалении личной группы.
 */
export const DISH_TEMPLATE_CODES = [
  'porridge',
  'soup',
  'salad',
  'drink',
  'other',
] as const;

export type DishTemplateCode = (typeof DISH_TEMPLATE_CODES)[number];

/** Названия системных групп: их нельзя менять. */
export const DISH_TEMPLATE_NAMES: Record<DishTemplateCode, string> = {
  porridge: 'Каши',
  soup: 'Супы',
  salad: 'Салаты',
  drink: 'Напитки',
  other: 'Прочее',
};

/** Порядок системных групп; у «Прочего» — заведомо большой номер. */
export const DISH_TEMPLATE_SORT: Record<DishTemplateCode, number> = {
  porridge: 0,
  soup: 1,
  salad: 2,
  drink: 3,
  other: 1000000,
};

/** Публиковать можно только в этих четырёх группах. */
export const PUBLISHABLE_GROUP_CODES: DishTemplateCode[] = [
  'porridge',
  'soup',
  'salad',
  'drink',
];

/**
 * Можно ли публиковать блюдо в группе с таким кодом.
 *
 * Проверка одна на сервис и на будущие чтения: «опубликовано» и «группа
 * публикуемая» должны решаться одинаково везде, где о публикации
 * спрашивают. `null` — личная группа, публикация в ней запрещена.
 */
export function isPublishableGroupCode(
  code: DishTemplateCode | null,
): boolean {
  return (
    code !== null &&
    (PUBLISHABLE_GROUP_CODES as readonly string[]).includes(code)
  );
}

/** С какого номера начинаются личные группы (после системных). */
export const FIRST_PERSONAL_GROUP_SORT = 4;

/** Петля личных групп: между «Напитки» и «Прочее». */
export const LAST_PERSONAL_GROUP_SORT = DISH_TEMPLATE_SORT.other - 1;

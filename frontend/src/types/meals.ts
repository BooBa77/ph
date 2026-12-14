/**
 * Питание на фронте: продукты, блюда, группы книги и поиск рецептов.
 *
 * Значения `unit` и `templateCode` — ровно те строки, что принимает
 * и отдаёт бэкенд (`backend/src/meals/meal.types.ts`). Подписи единиц
 * и системных групп живут только здесь.
 */

export const PRODUCT_UNITS = ['g', 'piece', 'can', 'pack'] as const
export type ProductUnit = (typeof PRODUCT_UNITS)[number]

/**
 * Подписи единиц.
 *
 * Короткие: «2 бан.» в строке состава читается лучше, чем «2 банки»
 * с согласованием, а согласование по-русски пришлось бы считать отдельно
 * для каждого числа.
 */
export const PRODUCT_UNIT_LABELS: Record<ProductUnit, string> = {
  g: 'г',
  piece: 'шт',
  can: 'бан.',
  pack: 'уп.',
}

/**
 * Категория продукта для секций админки (14.12.2026).
 *
 * Коды совпадают с `PRODUCT_CATEGORIES` на бэкенде. Порядок массива —
 * порядок секций: от круп к «Прочему».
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
] as const

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number]

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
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
}

/** Продукт справочника. */
export interface Product {
  id: number
  name: string
  unit: ProductUnit
  /** Вес одной единицы, граммы. Для граммов — 1. */
  weightPerUnitGrams: number
  /**
   * Мясной продукт (14.12.2026): в походе считается на «едоков минус
   * вегетарианцы». Флаг у продукта, а не у строки рецепта.
   */
  isMeat: boolean
}

/**
 * Код системной группы кулинарной книги (14.12.2026).
 *
 * Пять разделов есть у каждого человека всегда: их нельзя переименовать,
 * удалить или переставить. Личные группы стоят между «Напитки» и «Прочее»,
 * «Прочее» — всегда последнее.
 */
export const DISH_TEMPLATE_CODES = ['porridge', 'soup', 'salad', 'drink', 'other'] as const
export type DishTemplateCode = (typeof DISH_TEMPLATE_CODES)[number]

/** Названия системных групп: их нельзя менять (как и на сервере). */
export const DISH_TEMPLATE_LABELS: Record<DishTemplateCode, string> = {
  porridge: 'Каши',
  soup: 'Супы',
  salad: 'Салаты',
  drink: 'Напитки',
  other: 'Прочее',
}

/**
 * Группы, в которых разрешена публикация.
 *
 * «Прочее» и личные группы — не общеизвестный раздел: рецепт в них
 * не публикуется, и сервер снимает публикацию при переносе.
 */
export const PUBLISHABLE_DISH_TEMPLATES = ['porridge', 'soup', 'salad', 'drink'] as const
export type PublishableDishTemplate = (typeof PUBLISHABLE_DISH_TEMPLATES)[number]

/** Системные группы в фиксированном порядке показа. */
export const SYSTEM_DISH_TEMPLATES: readonly DishTemplateCode[] = [
  'porridge',
  'soup',
  'salad',
  'drink',
]

/**
 * Подсказка при непубликуемой группе — ровно тот текст, что просил заказчик.
 *
 * Хранится рядом с типами, а не в шаблоне: та же строка нужна в двух местах
 * (карточка рецепта и проверка перед публикацией), и копия разошлась бы.
 */
export const DISH_PUBLISH_GROUP_HINT =
  'Для публикации рецепта отнесите его к общеизвестной группе (Каши, Супы, Салаты или Напитки)'

/** Группа кулинарной книги. */
export interface DishGroup {
  id: number
  name: string
  /** Системная группа: её нельзя переименовать, удалить или переставить. */
  isSystem: boolean
  /** Код системной группы; `null` — личная группа. */
  templateCode: DishTemplateCode | null
  sortOrder: number
  /** Сколько рецептов лежит в группе. */
  dishCount: number
}

/** Ответ `GET /api/dish-groups` и всех ручек, которые возвращают список. */
export interface DishGroupsResponse {
  groups: DishGroup[]
  /** Куда сервер положит рецепт без группы. */
  defaultGroupId: number
}

/** Строка состава блюда. */
export interface DishIngredient {
  id: string
  product: Product
  /** Количество в единицах продукта. */
  amount: number
  /** Вес строки, граммы (считает бэкенд). */
  grams: number
  /**
   * Мясной продукт: в раскладке похода считается на «едоков минус
   * вегетарианцы», а не на всех. Значение приходит от продукта.
   */
  isMeat: boolean
}

/** Блюдо кулинарной книги. */
export interface Dish {
  id: string
  title: string
  note: string | null
  /** Группа книги: системная или личная. */
  groupId: number
  ingredients: DishIngredient[]
  /** Вес блюда по составу, граммы (считает бэкенд). */
  totalGrams: number
  /** Рецепт опубликован: виден в поиске другим людям. */
  isPublished: boolean
  /** Когда опубликован; `null` — не публиковался ни разу. */
  publishedAt: string | null
  /** Рейтинг: сколько взяли копию минус сколько поставили дизлайк. */
  rating: number
  /** Копию этого рецепта смотревший уже брал. */
  isDownloaded: boolean
  /** Смотревший поставил дизлайк. */
  isDisliked: boolean
  createdAt: string
}

/** Ответ `GET /api/dishes` — книга целиком. */
export interface DishBook extends DishGroupsResponse {
  dishes: Dish[]
}

/** Блюдо, созданное или изменённое на сервере. */
export interface DishInput {
  title: string
  note?: string | null
  groupId?: number
}

/** Что можно поменять у блюда. */
export interface DishPatch {
  title?: string
  note?: string | null
  groupId?: number
  isPublished?: boolean
}

/** Ответ на постановку и снятие дизлайка. */
export interface DishDislikeResult {
  rating: number
  isDisliked: boolean
}

/** Автор рецепта в поиске: только публичная часть профиля. */
export interface DishAuthor {
  id: string
  displayName: string
  avatarUrl: string | null
}

/** Рецепт в результатах поиска — блюдо вместе с автором. */
export interface DishSearchItem extends Dish {
  author: DishAuthor
}

/** Ответ `GET /api/dishes/search`. */
export interface DishSearchResult {
  dishes: DishSearchItem[]
  total: number
  limit: number
  offset: number
}

/** Порядок выдачи в поиске. */
export const DISH_SORTS = ['date', 'popular'] as const
export type DishSort = (typeof DISH_SORTS)[number]

export const DISH_SORT_LABELS: Record<DishSort, string> = {
  date: 'по дате публикации',
  popular: 'по популярности',
}

/**
 * Параметры поиска.
 *
 * `groups` — коды системных групп; пустой список означает «все группы».
 * `include`/`exclude` — id продуктов, `authors` — id людей, чьи рецепты
 * не показывать.
 */
export interface DishSearchParams {
  groups?: readonly string[]
  meat?: boolean
  include?: readonly number[]
  exclude?: readonly number[]
  authors?: readonly string[]
  q?: string
  sort?: DishSort
  limit?: number
  offset?: number
}

/** Группа в чужой опубликованной книге: только непустые показывает интерфейс. */
export interface UserDishGroup {
  id: number
  name: string
  templateCode: DishTemplateCode | null
  dishes: Dish[]
}

/** Ответ `GET /api/users/:id/dishes`. */
export interface UserDishBook {
  groups: UserDishGroup[]
}

/** Продукт в админке: архив и признак «используется в рецептах». */
export interface AdminProduct extends Product {
  isActive: boolean
  /**
   * На продукт ссылаются строки состава: единицу и вес тогда менять нельзя,
   * иначе поедут граммы уже собранных рецептов.
   */
  isUsed: boolean
  /** Секция админки: крупы, мясное, рыбное, овощи и т. д. */
  category: ProductCategory
}

/** Создание продукта в админке. */
export interface AdminProductInput {
  name: string
  unit: ProductUnit
  weightPerUnitGrams: number
  /** Мясной продукт: в походе считается без вегетарианцев. */
  isMeat?: boolean
  /** Категория для секции админки; по умолчанию «Прочее». */
  category?: ProductCategory
}

/** Правка продукта в админке. */
export interface AdminProductPatch {
  name?: string
  unit?: ProductUnit
  weightPerUnitGrams?: number
  isActive?: boolean
  isMeat?: boolean
  category?: ProductCategory
}

/** Количество с единицей: «200 г», «0,3 бан.». */
export function formatProductAmount(amount: number, unit: ProductUnit): string {
  const value = amount.toLocaleString('ru-RU', { maximumFractionDigits: 3 })

  return `${value} ${PRODUCT_UNIT_LABELS[unit]}`
}

/**
 * Подсказка продукта в поиске: единица и — кроме граммов — вес единицы.
 *
 * Для граммов вес единицы всегда 1, и «г, 1 г» читалось как две разные
 * единицы (замечание заказчика 14.12.2026). Для банки/упаковки/штуки вес
 * единицы нужен: «2 бан. по 340 г» человеку о чём-то говорит.
 */
export function formatProductHint(product: Product): string {
  if (product.unit === 'g') return '· г'

  return `· ${PRODUCT_UNIT_LABELS[product.unit]}, ${product.weightPerUnitGrams} г`
}

/**
 * Название группы для показа.
 *
 * У системной группы всегда каноничное имя, даже если сервер когда-нибудь
 * отдаст другое: порядок и названия «Каши, Супы, Салаты, Напитки» —
 * договорённость, а не пользовательские данные.
 */
export function dishGroupTitle(group: {
  name: string
  templateCode: DishTemplateCode | null
}): string {
  return group.templateCode ? DISH_TEMPLATE_LABELS[group.templateCode] : group.name
}

/** Публиковать рецепт можно только в четырёх общеизвестных группах. */
export function isPublishableTemplate(code: DishTemplateCode | null): boolean {
  return (
    code !== null && (PUBLISHABLE_DISH_TEMPLATES as readonly string[]).includes(code)
  )
}

/**
 * Порядок групп книги: системные по коду, личные между «Напитки» и «Прочее»,
 * «Прочее» последним.
 *
 * Сервер уже отдаёт их в этом порядке, но сортировка на клиенте страхует
 * от старого кеша и от ответа, собранного запросом без `ORDER BY`: секции
 * не должны перескакивать между загрузками.
 */
export function sortDishGroups(groups: readonly DishGroup[]): DishGroup[] {
  /** [полка, порядок внутри полки]: 0 — системные, 1 — личные, 2 — «Прочее». */
  const slot = (group: DishGroup): [number, number] => {
    if (group.templateCode === 'other') return [2, 0]

    const systemIndex = SYSTEM_DISH_TEMPLATES.indexOf(group.templateCode as DishTemplateCode)
    if (systemIndex >= 0) return [0, systemIndex]

    return [1, group.sortOrder]
  }

  return [...groups].sort((left, right) => {
    const [leftSlot, leftOrder] = slot(left)
    const [rightSlot, rightOrder] = slot(right)

    if (leftSlot !== rightSlot) return leftSlot - rightSlot
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    return left.id - right.id
  })
}

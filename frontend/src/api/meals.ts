import { apiFetch } from '@/api/client'
import type {
  Dish,
  DishBook,
  DishDislikeResult,
  DishGroupsResponse,
  DishIngredient,
  DishInput,
  DishPatch,
  DishSearchParams,
  DishSearchResult,
  Product,
  UserDishBook,
} from '@/types/meals'

/**
 * Питание: справочник продуктов (только чтение) и кулинарная книга.
 *
 * Продукты общие для всех, блюда — личные, и всё работает «от токена»:
 * владельца в теле нет.
 *
 * **С 14.12.2026 блюда живут в группах.** Книга — это не плоский список:
 * `GET /api/dishes` отдаёт ещё и группы с числом рецептов, а `GET
 * /api/dish-groups` — только группы. Оба ответа одной формы, поэтому
 * модалка группировки и экран книги не расходятся в типах.
 */

/**
 * GET /api/products?search=
 *
 * Поиск по подстроке названия. Пустая строка уходит как есть — бэкенд
 * отвечает пустым списком, и это правильно: справочник не листают,
 * его ищут.
 *
 * Продукты похода сюда не попадают: своя «экзотика» живёт в
 * `trip_products` и в справочник не примешивается.
 */
export async function searchProducts(search: string): Promise<Product[]> {
  const response = await apiFetch<{ products: Product[] }>(
    `/products?search=${encodeURIComponent(search)}`,
  )
  return response.products
}

/**
 * GET /api/dishes — мои блюда с составом и весом.
 *
 * Обёртка над книгой: раскладке похода нужен только список блюд, а группа
 * и публикация ей не интересны. Экран книги зовёт `fetchDishBook`, чтобы
 * получить тот же ответ целиком.
 */
export async function listDishes(): Promise<Dish[]> {
  const response = await apiFetch<DishBook>('/dishes')
  return response.dishes
}

/** GET /api/dishes — блюда, группы и группа по умолчанию. */
export async function fetchDishBook(): Promise<DishBook> {
  return apiFetch<DishBook>('/dishes')
}

/** POST /api/dishes — новое блюдо; без группы сервер положит его в «Прочее». */
export async function createDish(input: DishInput | string): Promise<Dish> {
  const body = typeof input === 'string' ? { title: input } : input

  return apiFetch<Dish>('/dishes', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * PATCH /api/dishes/:id — название, заметка, группа и публикация.
 *
 * После переноса в личную группу или «Прочее» сервер сам снимает
 * публикацию, поэтому ответ — блюдо целиком: клиент не должен гадать,
 * что стало с флагом.
 */
export async function updateDish(id: string, patch: DishPatch): Promise<Dish> {
  return apiFetch<Dish>(`/dishes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

/** DELETE /api/dishes/:id — блюдо уходит вместе с составом. */
export async function deleteDish(id: string): Promise<void> {
  await apiFetch<void>(`/dishes/${id}`, { method: 'DELETE' })
}

// ───────────────────────────── группы книги ─────────────────────────────

/** GET /api/dish-groups — системные и личные группы с числом рецептов. */
export async function fetchDishGroups(): Promise<DishGroupsResponse> {
  return apiFetch<DishGroupsResponse>('/dish-groups')
}

/** POST /api/dish-groups — новая личная группа. Ответ — весь список. */
export async function createDishGroup(name: string): Promise<DishGroupsResponse> {
  return apiFetch<DishGroupsResponse>('/dish-groups', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

/** PATCH /api/dish-groups/:id — переименование личной группы. */
export async function updateDishGroup(
  id: number,
  name: string,
): Promise<DishGroupsResponse> {
  return apiFetch<DishGroupsResponse>(`/dish-groups/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
}

/**
 * DELETE /api/dish-groups/:id — удалить личную группу.
 *
 * Рецепты не пропадают: сервер переносит их в «Прочее» и снимает
 * публикацию. Ответ — 204, группы больше нет; свежий список клиент
 * получает тем же `GET /dish-groups`.
 */
export async function deleteDishGroup(id: number): Promise<void> {
  await apiFetch<void>(`/dish-groups/${id}`, { method: 'DELETE' })
}

/** PATCH /api/dish-groups/:id/move — перестановка личной группы. */
export async function moveDishGroup(
  id: number,
  direction: 'up' | 'down',
): Promise<DishGroupsResponse> {
  return apiFetch<DishGroupsResponse>(`/dish-groups/${id}/move`, {
    method: 'PATCH',
    body: JSON.stringify({ direction }),
  })
}

// ─────────────────────────────── поиск ───────────────────────────────

/**
 * GET /api/dishes/search — опубликованные рецепты других людей.
 *
 * Свои рецепты сервер из выдачи убирает. Пустые фильтры в строку
 * не попадают: отсутствие параметра и пустой список значат одно и то же,
 * и адрес остаётся читаемым.
 */
export async function searchDishes(params: DishSearchParams = {}): Promise<DishSearchResult> {
  const query = new URLSearchParams()

  if (params.groups && params.groups.length > 0) query.set('groups', params.groups.join(','))
  if (params.meat !== undefined) query.set('meat', String(params.meat))
  if (params.include && params.include.length > 0) query.set('include', params.include.join(','))
  if (params.exclude && params.exclude.length > 0) query.set('exclude', params.exclude.join(','))
  if (params.authors && params.authors.length > 0) query.set('authors', params.authors.join(','))
  if (params.q && params.q.trim().length > 0) query.set('q', params.q.trim())
  if (params.sort) query.set('sort', params.sort)
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  if (params.offset !== undefined) query.set('offset', String(params.offset))

  const suffix = query.toString()

  return apiFetch<DishSearchResult>(`/dishes/search${suffix ? `?${suffix}` : ''}`)
}

/**
 * POST /api/dishes/:id/copy — взять рецепт себе.
 *
 * Копий сколько угодно: у каждого своя копия в книге, оригинал не меняется.
 * Ответ — новое блюдо смотревшего.
 */
export async function copyDish(id: string): Promise<Dish> {
  return apiFetch<Dish>(`/dishes/${id}/copy`, { method: 'POST' })
}

/** POST /api/dishes/:id/dislike — поставить дизлайк. */
export async function dislikeDish(id: string): Promise<DishDislikeResult> {
  return apiFetch<DishDislikeResult>(`/dishes/${id}/dislike`, { method: 'POST' })
}

/** DELETE /api/dishes/:id/dislike — снять дизлайк. */
export async function undislikeDish(id: string): Promise<DishDislikeResult> {
  return apiFetch<DishDislikeResult>(`/dishes/${id}/dislike`, { method: 'DELETE' })
}

// ─────────────────────────── чужая книга ───────────────────────────

/** GET /api/users/:id/dishes — опубликованная книга человека по группам. */
export async function listUserDishes(userId: string): Promise<UserDishBook> {
  return apiFetch<UserDishBook>(`/users/${userId}/dishes`)
}

// ───────────────────────────── состав блюда ─────────────────────────────

/**
 * POST /api/dishes/:id/ingredients
 *
 * Повторный продукт в блюде бэкенд отвергает 409: две строки с одним
 * продуктом означали бы два количества одного и того же.
 */
export async function addIngredient(
  dishId: string,
  productId: number,
  amount: number,
  isMeat = false,
): Promise<DishIngredient> {
  return apiFetch<DishIngredient>(`/dishes/${dishId}/ingredients`, {
    method: 'POST',
    body: JSON.stringify({ productId, amount, isMeat }),
  })
}

/** PATCH /api/dishes/ingredients/:id — количество и/или мясной флаг. */
export async function updateIngredient(
  ingredientId: string,
  amount: number,
  isMeat?: boolean,
): Promise<DishIngredient> {
  return apiFetch<DishIngredient>(`/dishes/ingredients/${ingredientId}`, {
    method: 'PATCH',
    body: JSON.stringify(isMeat === undefined ? { amount } : { amount, isMeat }),
  })
}

/** DELETE /api/dishes/ingredients/:id */
export async function deleteIngredient(ingredientId: string): Promise<void> {
  await apiFetch<void>(`/dishes/ingredients/${ingredientId}`, { method: 'DELETE' })
}

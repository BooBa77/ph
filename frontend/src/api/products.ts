import { apiFetch } from '@/api/client'
import type {
  AdminProduct,
  AdminProductInput,
  AdminProductPatch,
} from '@/types/meals'

/**
 * Продукты в админке (14.12.2026).
 *
 * Отдельный файл, а не продолжение `api/meals.ts`: публичный справочник
 * (`GET /api/products`) и админские ручки — разные права и разные адреса.
 * Админка живёт под `/products/admin`, и путь собирается здесь, чтобы
 * не разъезжаться по экранам.
 *
 * **Удаления нет, есть архив.** Физическое удаление выдернуло бы продукт
 * из состава рецептов, поэтому «в архив» ставит `isActive: false`,
 * а «вернуть» — `true`.
 *
 * **Единица и вес блокируются, если продукт используется.** Признак
 * `isUsed` считает сервер; интерфейс по нему гасит поле, но окончательно
 * отказывает всё равно сервер.
 */

const ADMIN_PRODUCTS = '/products/admin'

/** GET /api/products/admin?search= — все продукты, включая архивные. */
export async function listAdminProducts(search = ''): Promise<AdminProduct[]> {
  const query = search.trim().length > 0 ? `?search=${encodeURIComponent(search)}` : ''
  const response = await apiFetch<{ products: AdminProduct[] }>(`${ADMIN_PRODUCTS}${query}`)

  return response.products
}

/** POST /api/products/admin — новый продукт справочника. */
export async function createAdminProduct(input: AdminProductInput): Promise<AdminProduct> {
  return apiFetch<AdminProduct>(ADMIN_PRODUCTS, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** PATCH /api/products/admin/:id — название, единица, вес и архив. */
export async function updateAdminProduct(
  id: number,
  patch: AdminProductPatch,
): Promise<AdminProduct> {
  return apiFetch<AdminProduct>(`${ADMIN_PRODUCTS}/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

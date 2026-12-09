import {
  type AdminCombo,
  adminComboSchema,
  type Combo,
  comboSchema,
  type CreateComboRequest,
  type CreateProductRequest,
  type Product,
  productSchema,
  type UpdateComboRequest,
  type UpdateProductRequest,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

/**
 * `GET /combos`: combos on sale, by name (public). `inStock` is about the stock of `cinemaId`:
 * stock is counted per cinema (ROADMAP C.2).
 */
export async function listCombos(cinemaId: string): Promise<Combo[]> {
  const res = await apiClient.get<unknown>('/combos', { params: { cinemaId } });
  return z.array(comboSchema).parse(res.data);
}

export async function listAdminCombos(cinemaId: string): Promise<AdminCombo[]> {
  const res = await apiClient.get<unknown>('/admin/combos', { params: { cinemaId } });
  return z.array(adminComboSchema).parse(res.data);
}

export async function createCombo(body: CreateComboRequest): Promise<AdminCombo> {
  const res = await apiClient.post<unknown>('/admin/combos', body);
  return adminComboSchema.parse(res.data);
}

export async function updateCombo(id: string, body: UpdateComboRequest): Promise<AdminCombo> {
  const res = await apiClient.patch<unknown>(`/admin/combos/${id}`, body);
  return adminComboSchema.parse(res.data);
}

export async function deleteCombo(id: string): Promise<void> {
  await apiClient.delete(`/admin/combos/${id}`);
}

export const comboKeys = {
  public: ['combos', 'public'] as const,
  admin: ['combos', 'admin'] as const,
};

/** Combos on sale with `inStock` at `cinemaId`; waits until the cinema is known. */
export const useCombos = (cinemaId: string | undefined) =>
  useQuery({
    queryKey: [...comboKeys.public, cinemaId],
    queryFn: () => listCombos(cinemaId!),
    enabled: cinemaId !== undefined,
  });

export const useAdminCombos = (cinemaId: string | undefined) =>
  useQuery({
    queryKey: [...comboKeys.admin, cinemaId],
    queryFn: () => listAdminCombos(cinemaId!),
    enabled: cinemaId !== undefined,
  });

// ─── Products and stock (UC-A04) ───

/** Stock and units held are those of `cinemaId` (ROADMAP C.2). */
export async function listProducts(cinemaId: string): Promise<Product[]> {
  const res = await apiClient.get<unknown>('/admin/products', { params: { cinemaId } });
  return z.array(productSchema).parse(res.data);
}

/** `stockQuantity` goes to `cinemaId`; every other cinema starts with none. */
export async function createProduct(
  cinemaId: string,
  body: CreateProductRequest,
): Promise<Product> {
  const res = await apiClient.post<unknown>('/admin/products', body, { params: { cinemaId } });
  return productSchema.parse(res.data);
}

/** `stockDelta` changes the stock at `cinemaId`. */
export async function updateProduct(
  id: string,
  cinemaId: string,
  body: UpdateProductRequest,
): Promise<Product> {
  const res = await apiClient.patch<unknown>(`/admin/products/${id}`, body, {
    params: { cinemaId },
  });
  return productSchema.parse(res.data);
}

export async function deleteProduct(id: string): Promise<void> {
  await apiClient.delete(`/admin/products/${id}`);
}

export const productKeys = { all: ['products', 'admin'] as const };

export const useProducts = (cinemaId: string | undefined) =>
  useQuery({
    queryKey: [...productKeys.all, cinemaId],
    queryFn: () => listProducts(cinemaId!),
    enabled: cinemaId !== undefined,
  });

import {
  type AdminUser,
  adminUserSchema,
  type AdminUserStatus,
  type AdminUserType,
  type Page,
  type Role,
} from '@ticketify/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

const pageSchema = z.object({
  items: z.array(adminUserSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

export interface AdminUsersQuery {
  type?: AdminUserType;
  q?: string;
  role?: Role;
  cinemaId?: string;
  status?: AdminUserStatus;
  page?: number;
  pageSize?: number;
}

/** UC-A08. */
export async function listAdminUsers(query: AdminUsersQuery): Promise<Page<AdminUser>> {
  const params = { pageSize: 20, ...query, q: query.q || undefined };
  return pageSchema.parse((await apiClient.get<unknown>('/admin/users', { params })).data);
}

export const setUserRole = async (id: string, role: Role) =>
  adminUserSchema.parse((await apiClient.patch<unknown>(`/admin/users/${id}/role`, { role })).data);

export const setUserCinema = async (id: string, cinemaId: string) =>
  adminUserSchema.parse(
    (await apiClient.put<unknown>(`/admin/users/${id}/cinema`, { cinemaId })).data,
  );

export const lockUser = async (id: string, reason: string) =>
  adminUserSchema.parse(
    (await apiClient.post<unknown>(`/admin/users/${id}/lock`, { reason })).data,
  );

export const unlockUser = async (id: string) =>
  adminUserSchema.parse((await apiClient.post<unknown>(`/admin/users/${id}/unlock`)).data);

export const adminUserKeys = {
  all: ['admin', 'users'] as const,
  list: (query: AdminUsersQuery) => ['admin', 'users', query] as const,
};

export const useAdminUsers = (query: AdminUsersQuery) =>
  useQuery({
    queryKey: adminUserKeys.list(query),
    queryFn: () => listAdminUsers(query),
    placeholderData: keepPreviousData,
  });

import {
  type AdminCinema,
  type AdminCinemaDetail,
  adminCinemaDetailSchema,
  adminCinemaSchema,
  type CinemaReport,
  type CinemaSpecialShowtime,
  cinemaSpecialShowtimeSchema,
  cinemaReportSchema,
  type CinemaStatus,
  type CreateCinemaRequest,
  priceRuleSchema,
  type PublicCinema,
  publicCinemaSchema,
  type UpdateCinemaRequest,
} from '@ticketify/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

// ─── Public ───

/** `GET /cinemas`: the ACTIVE cinemas, by name. */
export async function listCinemas(): Promise<PublicCinema[]> {
  return z.array(publicCinemaSchema).parse((await apiClient.get<unknown>('/cinemas')).data);
}

export async function getCinema(id: string): Promise<PublicCinema> {
  return publicCinemaSchema.parse((await apiClient.get<unknown>(`/cinemas/${id}`)).data);
}

export async function listSpecialShowtimes(id: string): Promise<CinemaSpecialShowtime[]> {
  const res = await apiClient.get<unknown>(`/cinemas/${id}/special-showtimes`);
  return z.array(cinemaSpecialShowtimeSchema).parse(res.data);
}

export async function listCinemaPriceRules(id: string) {
  const res = await apiClient.get<unknown>(`/cinemas/${id}/price-rules`);
  return z.array(priceRuleSchema).parse(res.data);
}

// ─── Admin ───

export async function listAdminCinemas(): Promise<AdminCinema[]> {
  return z.array(adminCinemaSchema).parse((await apiClient.get<unknown>('/admin/cinemas')).data);
}

export async function getAdminCinema(id: string): Promise<AdminCinemaDetail> {
  return adminCinemaDetailSchema.parse((await apiClient.get<unknown>(`/admin/cinemas/${id}`)).data);
}

export const createCinema = async (body: CreateCinemaRequest) =>
  adminCinemaSchema.parse((await apiClient.post<unknown>('/admin/cinemas', body)).data);

export const updateCinema = async (id: string, body: UpdateCinemaRequest) =>
  adminCinemaSchema.parse((await apiClient.patch<unknown>(`/admin/cinemas/${id}`, body)).data);

export const setCinemaStatus = async (id: string, status: CinemaStatus) =>
  adminCinemaSchema.parse(
    (await apiClient.patch<unknown>(`/admin/cinemas/${id}/status`, { status })).data,
  );

export const assignCinemaManager = async (id: string, userId: string) =>
  adminCinemaSchema.parse(
    (await apiClient.put<unknown>(`/admin/cinemas/${id}/manager`, { userId })).data,
  );

export const removeCinemaManager = async (id: string) =>
  adminCinemaSchema.parse((await apiClient.delete<unknown>(`/admin/cinemas/${id}/manager`)).data);

// ─── Manager ───

/** `GET /manager/cinemas`: the cinemas the signed-in manager runs. */
export async function listManagedCinemas(): Promise<AdminCinema[]> {
  return z.array(adminCinemaSchema).parse((await apiClient.get<unknown>('/manager/cinemas')).data);
}

export async function getManagedCinema(id: string): Promise<AdminCinema> {
  return adminCinemaSchema.parse((await apiClient.get<unknown>(`/manager/cinemas/${id}`)).data);
}

export async function getCinemaReport(
  id: string,
  range: { from: string; to: string },
): Promise<CinemaReport> {
  const res = await apiClient.get<unknown>(`/manager/cinemas/${id}/reports`, { params: range });
  return cinemaReportSchema.parse(res.data);
}

// ─── Queries ───

export const cinemaKeys = {
  all: ['cinemas'] as const,
  public: ['cinemas', 'public'] as const,
  admin: ['cinemas', 'admin'] as const,
  adminDetail: (id: string) => ['cinemas', 'admin', id] as const,
  managed: ['cinemas', 'managed'] as const,
  managedOne: (id: string) => ['cinemas', 'managed', id] as const,
  report: (id: string, range: { from: string; to: string }) =>
    ['cinemas', 'report', id, range] as const,
};

export const useCinema = (id: string) =>
  useQuery({ queryKey: ['cinemas', 'public', id], queryFn: () => getCinema(id) });

export const useCinemaSpecialShowtimes = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['cinemas', 'special', id],
    queryFn: () => listSpecialShowtimes(id),
    enabled,
  });

export const useCinemaPriceRules = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['cinemas', 'prices', id],
    queryFn: () => listCinemaPriceRules(id),
    enabled,
  });

export const useCinemas = () => useQuery({ queryKey: cinemaKeys.public, queryFn: listCinemas });

export const useAdminCinemas = (enabled = true) =>
  useQuery({ queryKey: cinemaKeys.admin, queryFn: listAdminCinemas, enabled });

export const useAdminCinema = (id: string | null) =>
  useQuery({
    queryKey: cinemaKeys.adminDetail(id ?? ''),
    queryFn: () => getAdminCinema(id!),
    enabled: id !== null,
  });

export const useManagedCinemas = () =>
  useQuery({ queryKey: cinemaKeys.managed, queryFn: listManagedCinemas });

export const useManagedCinema = (id: string) =>
  useQuery({ queryKey: cinemaKeys.managedOne(id), queryFn: () => getManagedCinema(id) });

export const useCinemaReport = (id: string, range: { from: string; to: string }) =>
  useQuery({
    queryKey: cinemaKeys.report(id, range),
    queryFn: () => getCinemaReport(id, range),
    placeholderData: keepPreviousData,
  });

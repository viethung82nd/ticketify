import {
  type AdminShowtime,
  adminShowtimeSchema,
  type CheckInProgress,
  checkInProgressSchema,
  type StaffScope,
  staffScopeSchema,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

export const staffKeys = {
  scope: ['staff', 'scope'] as const,
  showtimes: (date: string) => ['staff', 'showtimes', date] as const,
};

/** `GET /staff/scope`: the rooms the member of staff works in. */
export const useStaffScope = () =>
  useQuery({
    queryKey: staffKeys.scope,
    queryFn: async (): Promise<StaffScope> =>
      staffScopeSchema.parse((await apiClient.get<unknown>('/staff/scope')).data),
    staleTime: 5 * 60_000,
  });

/** `GET /staff/showtimes?date=`: scheduled showtimes of that cinema day in the staff's rooms. */
export const useStaffShowtimes = (date: string) =>
  useQuery({
    queryKey: staffKeys.showtimes(date),
    queryFn: async (): Promise<AdminShowtime[]> =>
      adminShowtimeSchema
        .array()
        .parse((await apiClient.get<unknown>('/staff/showtimes', { params: { date } })).data),
    // Seat counts move with every sale: refresh while the screen is open.
    refetchInterval: 30_000,
  });

/** `GET /staff/showtimes/:id/check-in`: tickets gone in; polled so every door sees the others. */
export const useCheckInProgress = (showtimeId: string | null) =>
  useQuery({
    queryKey: ['staff', 'check-in', showtimeId] as const,
    queryFn: async (): Promise<CheckInProgress> =>
      checkInProgressSchema.parse(
        (await apiClient.get<unknown>(`/staff/showtimes/${showtimeId}/check-in`)).data,
      ),
    enabled: showtimeId !== null,
    refetchInterval: 5_000,
  });

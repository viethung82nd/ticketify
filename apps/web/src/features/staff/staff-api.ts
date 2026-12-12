import {
  type DoorTicketHit,
  doorTicketHitSchema,
  type ShowtimeTicket,
  showtimeTicketSchema,
  type StaffScope,
  staffScopeSchema,
  type StaffShowtime,
  staffShowtimeSchema,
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

/**
 * `GET /staff/showtimes?date=`: scheduled showtimes of that cinema day in the staff's rooms, with
 * their good seats left (counted by the API).
 */
export const useStaffShowtimes = (date: string) =>
  useQuery({
    queryKey: staffKeys.showtimes(date),
    queryFn: async (): Promise<StaffShowtime[]> =>
      staffShowtimeSchema
        .array()
        .parse((await apiClient.get<unknown>('/staff/showtimes', { params: { date } })).data),
    // Seat counts move with every sale: refresh while the screen is open.
    refetchInterval: 30_000,
  });

/**
 * `GET /staff/showtimes/:id/tickets`: the showtime's tickets and who went in; polled so every
 * door sees the others. Under ['staff', 'check-in'], which every scan invalidates.
 */
export const useShowtimeTickets = (showtimeId: string | null) =>
  useQuery({
    queryKey: ['staff', 'check-in', showtimeId, 'tickets'] as const,
    queryFn: async (): Promise<ShowtimeTicket[]> =>
      showtimeTicketSchema
        .array()
        .parse((await apiClient.get<unknown>(`/staff/showtimes/${showtimeId}/tickets`)).data),
    enabled: showtimeId !== null,
    refetchInterval: 5_000,
  });

/**
 * `GET /staff/showtimes/:id/tickets/search?q=`: the door's search for a customer without their
 * QR. Runs only for a query the API accepts (2 characters or more).
 */
export const useDoorTicketSearch = (showtimeId: string, query: string) =>
  useQuery({
    queryKey: ['staff', 'check-in', showtimeId, 'search', query] as const,
    queryFn: async (): Promise<DoorTicketHit[]> =>
      doorTicketHitSchema.array().parse(
        (
          await apiClient.get<unknown>(`/staff/showtimes/${showtimeId}/tickets/search`, {
            params: { q: query },
          })
        ).data,
      ),
    enabled: query.length >= 2 && /^[A-Za-z0-9 +.-]+$/.test(query),
  });

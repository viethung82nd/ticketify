import {
  type CheckInRequest,
  type CheckInResponse,
  checkInResponseSchema,
  checkInUndoResponseSchema,
  type MyTickets,
  myTicketsSchema,
  type TicketPdfLink,
  ticketPdfLinkSchema,
} from '@ticketify/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

/** `POST /tickets/check-in` (staff). Every verdict is a 200; only a bad request throws. */
export async function checkInTicket(body: CheckInRequest): Promise<CheckInResponse> {
  const res = await apiClient.post<unknown>('/tickets/check-in', body);
  return checkInResponseSchema.parse(res.data);
}

/** `POST /tickets/check-in/undo`: the codes that went back to ISSUED (own scans, last 30 s). */
export async function undoCheckIn(codes: string[]): Promise<string[]> {
  const res = await apiClient.post<unknown>('/tickets/check-in/undo', { codes });
  return checkInUndoResponseSchema.parse(res.data).codes;
}

/** `GET /bookings/:id/ticket-pdf`: a short-lived link straight to object storage. */
export async function getTicketPdfLink(bookingId: string): Promise<TicketPdfLink> {
  const res = await apiClient.get<unknown>(`/bookings/${bookingId}/ticket-pdf`);
  return ticketPdfLinkSchema.parse(res.data);
}

export const useCheckIn = () => useMutation({ mutationFn: checkInTicket });

/**
 * Asks for a fresh link and opens it. The link is minutes long and the file is served by storage,
 * so there is nothing to keep: each download asks again.
 */
export const useTicketPdf = () =>
  useMutation({
    mutationFn: getTicketPdfLink,
    onSuccess: (link) => {
      window.open(link.url, '_blank', 'noopener,noreferrer');
    },
  });

/** `GET /bookings/:id/tickets` (UC-C03): the tickets of one of your bookings, each with its QR. */
export async function getMyTickets(bookingId: string): Promise<MyTickets> {
  const res = await apiClient.get<unknown>(`/bookings/${bookingId}/tickets`);
  return myTicketsSchema.parse(res.data);
}

export const myTicketKeys = {
  all: ['me', 'tickets'] as const,
  ofBooking: (bookingId: string) => ['me', 'tickets', bookingId] as const,
};

/**
 * A scan at the door arrives as `ticket:checked_in` (useNotificationStream), which invalidates
 * this; the QR is also dropped on its own once the showtime ends (refetch on focus).
 */
export const useMyTickets = (bookingId: string, enabled = true) =>
  useQuery({
    queryKey: myTicketKeys.ofBooking(bookingId),
    queryFn: () => getMyTickets(bookingId),
    enabled,
  });

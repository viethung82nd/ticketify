import { z } from 'zod';
import { SeatType } from '../enums.js';

/** Tickets: the PDF of a booking (ROADMAP 4.5) and, from 4.7, check-in. */

export const TICKET_LIMITS = {
  /** Lifetime of a presigned ticket PDF link: long enough to open, short enough not to share. */
  pdfUrlTtlSeconds: 5 * 60,
  /** Characters of a `tickets.code` (`TicketCodes`). */
  codeLength: 12,
  /** A check-in can be taken back by the staff member who made it for this long (door UI: 10 s). */
  undoWindowSeconds: 30,
  /** Tickets per undo request: one booking at most. */
  undoCodesMax: 10,
  /** Doors open this long before the start: an earlier scan is TOO_EARLY. shortcut: fixed per app, make it per cinema if asked. */
  doorsOpenMinutes: 25,
} as const;

/** Where a booking's PDF lives in object storage. One fixed key, overwritten in place. */
export const TICKET_PDF_PREFIX = 'tickets/';

export const ticketPdfKey = (bookingId: string): string => `${TICKET_PDF_PREFIX}${bookingId}.pdf`;

/** What `GET /bookings/:id/ticket-pdf` answers: a short-lived link straight to storage. */
export const ticketPdfLinkSchema = z.object({
  url: z.string(),
  /** Seconds the link stays valid. */
  expiresIn: z.number().int(),
});
export type TicketPdfLink = z.infer<typeof ticketPdfLinkSchema>;

// ─── Check-in (ROADMAP 4.7) ───

/**
 * What one check-in attempt turned out to be. Every verdict comes back with HTTP 200: a staff
 * device at the door wants an answer to show, not an exception to handle, and "this code does not
 * exist" is as normal an answer as "welcome in".
 */
export const CheckInResult = {
  /** The ticket was ISSUED and is now CHECKED_IN. The only verdict that lets someone in. */
  OK: 'OK',
  /** It had already been checked in; `ticket.checkedInAt` says when. */
  ALREADY_USED: 'ALREADY_USED',
  /** A real ticket, but for another showtime than the door being watched. */
  WRONG_SHOWTIME: 'WRONG_SHOWTIME',
  /** The ticket was voided (a refund, an admin correction). */
  VOID: 'VOID',
  /** Still ISSUED, but its showtime has ended (`endsAt <= now`): the ticket can no longer be used. */
  SHOWTIME_ENDED: 'SHOWTIME_ENDED',
  /** Still ISSUED, but its doors are not open yet (before `startsAt - doorsOpenMinutes`). */
  TOO_EARLY: 'TOO_EARLY',
  /** No ticket has this code, or the QR token's signature does not check out. */
  NOT_FOUND: 'NOT_FOUND',
  /** A booking code typed by hand whose booking is still waiting for payment: no ticket yet. */
  UNPAID: 'UNPAID',
} as const;
export type CheckInResult = (typeof CheckInResult)[keyof typeof CheckInResult];

/**
 * `POST /tickets/check-in`: either a `token` (the whole QR payload, signature included) or a
 * `code` typed by hand, never both. `showtimeId` is the showtime whose door is being watched;
 * leave it out to accept a ticket for any showtime.
 */
export const checkInRequestSchema = z
  .object({
    token: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    showtimeId: z.uuid().optional(),
  })
  .refine((body) => Boolean(body.token) !== Boolean(body.code), {
    error: 'Provide either token or code, not both',
  });
export type CheckInRequest = z.infer<typeof checkInRequestSchema>;

/** What the door needs to show the person holding the ticket. */
export const checkedTicketSchema = z.object({
  code: z.string(),
  seatLabel: z.string(),
  seatType: z.enum(SeatType),
  status: z.string(),
  movieTitle: z.string(),
  roomName: z.string(),
  /** ISO instant the showtime starts. */
  showtimeStartsAt: z.string(),
  showtimeId: z.uuid(),
  bookingCode: z.string(),
  /** ISO instant of the check-in: now for `OK`, the earlier one for `ALREADY_USED`. */
  checkedInAt: z.string().nullable(),
  /** Who checked it in (S11): settles "I never went in" at the door. Null until checked in. */
  checkedInByName: z.string().nullable(),
});
export type CheckedTicket = z.infer<typeof checkedTicketSchema>;

const checkInVerdictSchema = z.object({
  result: z.enum(Object.values(CheckInResult)),
  ticket: checkedTicketSchema.optional(),
});

/**
 * `ticket` is absent only for `NOT_FOUND`, where there is nothing to describe.
 *
 * A booking code typed by hand (UC-S05) checks in every ticket of the booking: `batch` holds one
 * verdict per ticket, and `result`/`ticket` sum it up (`OK` when at least one went in).
 */
export const checkInResponseSchema = checkInVerdictSchema.extend({
  batch: z.array(checkInVerdictSchema).optional(),
});
export type CheckInResponse = z.infer<typeof checkInResponseSchema>;

export const TicketErrorCode = {
  /** The booking is not CONFIRMED, so it has no ticket and never had a PDF. */
  BOOKING_NOT_CONFIRMED: 'BOOKING_NOT_CONFIRMED',
  /** Confirmed, but the worker has not uploaded the file yet: try again in a moment. */
  TICKET_PDF_NOT_READY: 'TICKET_PDF_NOT_READY',
  /**
   * Check-in: too many hand-typed codes that matched no ticket, per staff member and window
   * (`details.retryAfterSeconds`). QR scans are never limited.
   */
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type TicketErrorCode = (typeof TicketErrorCode)[keyof typeof TicketErrorCode];

// ─── The customer's own tickets (UC-C03) ───

/** Why a ticket shows no QR. */
export const QrUnavailableReason = {
  /** The booking is not CONFIRMED (waiting for payment, expired, under review). */
  NOT_CONFIRMED: 'NOT_CONFIRMED',
  /** Already scanned at the door: the QR would only say "already used". */
  CHECKED_IN: 'CHECKED_IN',
  VOID: 'VOID',
  /** The showtime is over. */
  SHOWTIME_ENDED: 'SHOWTIME_ENDED',
} as const;
export type QrUnavailableReason = (typeof QrUnavailableReason)[keyof typeof QrUnavailableReason];

/**
 * One ticket of the customer's booking. `qrPayload` is the signed token the door scans (the same
 * one the PDF prints) and `qrImage` a PNG data URL of it; both are `null` with a reason when the
 * ticket cannot be used now.
 */
export const myTicketSchema = z.object({
  code: z.string(),
  seatLabel: z.string(),
  status: z.string(),
  checkedInAt: z.string().nullable(),
  qrPayload: z.string().nullable(),
  qrImage: z.string().nullable(),
  qrUnavailableReason: z.enum(Object.values(QrUnavailableReason)).nullable(),
});
export type MyTicket = z.infer<typeof myTicketSchema>;

/** `GET /bookings/:id/tickets`. */
export const myTicketsSchema = z.object({
  bookingId: z.uuid(),
  tickets: z.array(myTicketSchema),
});
export type MyTickets = z.infer<typeof myTicketsSchema>;

/** `GET /staff/showtimes/:id/check-in`: how many of a showtime's tickets have gone in. */
export const checkInProgressSchema = z.object({
  /** Valid tickets (issued or checked in): voided ones do not count. */
  tickets: z.number().int(),
  checkedIn: z.number().int(),
});
export type CheckInProgress = z.infer<typeof checkInProgressSchema>;

/** `POST /tickets/check-in/undo`: take back check-ins this staff member made a moment ago. */
export const checkInUndoRequestSchema = z.object({
  codes: z.array(z.string().min(1)).min(1).max(TICKET_LIMITS.undoCodesMax),
});
export type CheckInUndoRequest = z.infer<typeof checkInUndoRequestSchema>;

/** The codes that went back to ISSUED; a code outside the window or not yours is left out. */
export const checkInUndoResponseSchema = z.object({ codes: z.array(z.string()) });
export type CheckInUndoResponse = z.infer<typeof checkInUndoResponseSchema>;

/**
 * One ticket of a showtime as the door counts it (`GET /staff/showtimes/:id/tickets`): no customer
 * data, since every ticket of the room comes down at once.
 */
export const showtimeTicketSchema = z.object({
  code: z.string(),
  seatLabel: z.string(),
  seatType: z.enum(SeatType),
  /** ISSUED or CHECKED_IN: voided tickets are not listed. */
  status: z.string(),
  checkedInAt: z.string().nullable(),
  bookingCode: z.string(),
});
export type ShowtimeTicket = z.infer<typeof showtimeTicketSchema>;

/** Results of one search at the door, at most. */
export const DOOR_SEARCH_LIMIT = 8;

/**
 * `GET /staff/showtimes/:id/tickets/search?q=`: a customer without their QR, found by seat,
 * booking code or at least three digits of the phone. Name and phone come back masked
 * ("Nguyễn M. An", "09•••••567"): enough to check with the customer, not to copy.
 */
export const doorTicketHitSchema = showtimeTicketSchema.extend({
  /** Null for a counter sale: the booking belongs to the cashier. */
  customerName: z.string().nullable(),
  /** The phone given at the counter, else the account's phone. */
  customerPhone: z.string().nullable(),
});
export type DoorTicketHit = z.infer<typeof doorTicketHitSchema>;

/** "0901234567" → "09•••••567". */
export const maskPhone = (phone: string): string =>
  phone.length <= 5
    ? phone
    : `${phone.slice(0, 2)}${'•'.repeat(phone.length - 5)}${phone.slice(-3)}`;

/** "Nguyễn Minh An" → "Nguyễn M. An": family and given name, middle names as initials. */
export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 2) return parts.join(' ');
  return [parts[0], ...parts.slice(1, -1).map((part) => `${part[0]}.`), parts.at(-1)].join(' ');
}

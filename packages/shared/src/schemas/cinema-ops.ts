import { z } from 'zod';
import {
  BookingStatus,
  FeedbackCategory,
  FeedbackStatus,
  FeedbackVisibility,
  InventoryTxnType,
  PosShiftStatus,
  PaymentProvider,
  PaymentStatus,
  RefundMethod,
  RefundReason,
  RefundStatus,
  Role,
  RoomStatus,
  SalesChannel,
  ShiftSlot,
  TicketStatus,
} from '../enums.js';
import { AUTH_LIMITS, PHONE_PATTERN } from './auth.js';
import { salesReportSchema } from './sales-report.js';

/**
 * Cinema operations run by a cinema manager (UC-M01–M12,
 * docs/archive/implementation/multi-cinema-architecture.md). Shared building blocks first; each use case
 * adds its own section below.
 */

// ─── Manager PIN (MC-5) ───

/** Exactly six digits. */
export const MANAGER_PIN = /^\d{6}$/;

export const MANAGER_PIN_LIMITS = {
  /** Wrong PINs allowed per manager per window before `429 TOO_MANY_ATTEMPTS`. */
  attemptsMax: 5,
  attemptWindowSeconds: 15 * 60,
} as const;

/** `PUT /me/manager-pin`: the current password proves who sets it. */
export const setManagerPinRequestSchema = z.object({
  currentPassword: z.string().min(1),
  pin: z.string().regex(MANAGER_PIN),
});
export type SetManagerPinRequest = z.infer<typeof setManagerPinRequestSchema>;

/**
 * How a privileged action is approved: the PIN of the manager acting in their own session, or, at
 * the counter (POS popup), the email and PIN of a manager of the cinema.
 */
export const managerApprovalSchema = z.object({
  managerPin: z.string().regex(MANAGER_PIN),
  /** Only on counter routes, where the caller is a member of staff and not the manager. */
  managerEmail: z.email().optional(),
});
export type ManagerApproval = z.infer<typeof managerApprovalSchema>;

/** Errors of the approval step shared by every privileged action. */
export const ApprovalErrorCode = {
  /** The manager has not set a PIN yet (`PUT /me/manager-pin`). */
  MANAGER_PIN_NOT_SET: 'MANAGER_PIN_NOT_SET',
  /** Wrong PIN, or the email is not a manager of this cinema (same answer, nothing leaks). */
  MANAGER_PIN_INVALID: 'MANAGER_PIN_INVALID',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type ApprovalErrorCode = (typeof ApprovalErrorCode)[keyof typeof ApprovalErrorCode];

// ─── Errors of every cinema operation ───

export const CinemaOpsErrorCode = {
  /** UC-M10: no employee with this id works for this cinema. */
  STAFF_NOT_FOUND: 'STAFF_NOT_FOUND',
  /** UC-M10: a manager may only give the roles POS_STAFF and TICKET_CHECKER. */
  ROLE_NOT_ALLOWED: 'ROLE_NOT_ALLOWED',
  /** UC-M10: a shift outside the week being planned, or for a suspended employee. */
  INVALID_SHIFTS: 'INVALID_SHIFTS',
  /** UC-M03 (MC-17): the room has scheduled showtimes still to come in that period. */
  ROOM_HAS_UPCOMING_SHOWTIMES: 'ROOM_HAS_UPCOMING_SHOWTIMES',
  /** UC-M03 3a: some seats are held or sold in showtimes to come; `details.affected`. */
  SEATS_HAVE_BOOKINGS: 'SEATS_HAVE_BOOKINGS',
} as const;
export type CinemaOpsErrorCode = (typeof CinemaOpsErrorCode)[keyof typeof CinemaOpsErrorCode];

// ─── UC-M10 employees and shifts ───

/** The only roles a cinema manager can give (no ADMIN, no CINEMA_MANAGER: MC-26). */
export const MANAGEABLE_STAFF_ROLES = [Role.POS_STAFF, Role.TICKET_CHECKER] as const;
export type ManageableStaffRole = (typeof MANAGEABLE_STAFF_ROLES)[number];

export const STAFF_LIMITS = { lockReasonMax: 200, weekEntriesMax: 300 } as const;

export const createEmployeeRequestSchema = z.object({
  email: z.email().max(AUTH_LIMITS.emailMax),
  fullName: z.string().trim().min(1).max(AUTH_LIMITS.fullNameMax),
  phone: z.string().regex(PHONE_PATTERN).optional(),
  role: z.enum(MANAGEABLE_STAFF_ROLES),
  /** Initial password the manager hands over; the employee changes it from their profile. */
  password: z.string().min(AUTH_LIMITS.passwordMin).max(AUTH_LIMITS.passwordMax),
});
export type CreateEmployeeRequest = z.infer<typeof createEmployeeRequestSchema>;

export const updateEmployeeRequestSchema = z.object({
  role: z.enum(MANAGEABLE_STAFF_ROLES).optional(),
  fullName: z.string().trim().min(1).max(AUTH_LIMITS.fullNameMax).optional(),
  phone: z.string().regex(PHONE_PATTERN).nullable().optional(),
});
export type UpdateEmployeeRequest = z.infer<typeof updateEmployeeRequestSchema>;

export const lockEmployeeRequestSchema = z.object({
  reason: z.string().trim().min(1).max(STAFF_LIMITS.lockReasonMax),
});
export type LockEmployeeRequest = z.infer<typeof lockEmployeeRequestSchema>;

export const cinemaEmployeeSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  role: z.enum(Role),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
  /** Rooms the manager picked for them; empty = every room of the cinema (MC-58). */
  rooms: z.array(z.object({ id: z.uuid(), name: z.string() })),
  assignedAt: z.string(),
});
export type CinemaEmployee = z.infer<typeof cinemaEmployeeSchema>;

export const staffShiftSchema = z.object({
  userId: z.uuid(),
  /** Cinema calendar day, YYYY-MM-DD. */
  date: z.iso.date(),
  slot: z.enum(ShiftSlot),
});
export type StaffShiftEntry = z.infer<typeof staffShiftSchema>;

/** `PUT …/shifts`: replaces every shift of the cinema in the week starting on `weekStart`. */
export const setWeekShiftsRequestSchema = z.object({
  /** A Monday. */
  weekStart: z.iso.date(),
  entries: z.array(staffShiftSchema).max(STAFF_LIMITS.weekEntriesMax),
});
export type SetWeekShiftsRequest = z.infer<typeof setWeekShiftsRequestSchema>;

export const weekShiftsSchema = z.object({
  weekStart: z.iso.date(),
  entries: z.array(staffShiftSchema.extend({ fullName: z.string() })),
});
export type WeekShifts = z.infer<typeof weekShiftsSchema>;

// ─── UC-M03 room status and long-term seat maintenance ───

export const ROOM_OPS_LIMITS = { reasonMax: 200, seatsMax: 60 } as const;

/** `PATCH …/rooms/:roomId/status`. INACTIVE and MAINTENANCE need a reason. */
export const updateRoomStatusRequestSchema = z
  .object({
    status: z.enum(RoomStatus),
    reason: z.string().trim().min(1).max(ROOM_OPS_LIMITS.reasonMax).optional(),
    /** Expected end of the maintenance (informative). */
    until: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((body) => body.status === RoomStatus.ACTIVE || body.reason !== undefined, {
    error: 'Nhập lý do tạm ngưng',
    path: ['reason'],
  });
export type UpdateRoomStatusRequest = z.infer<typeof updateRoomStatusRequestSchema>;

/**
 * `POST …/rooms/:roomId/maintenance`: take broken seats out of sale for every showtime to come.
 * Seats already held or sold stay with their customer; the answer lists them (with the booking
 * codes) and, unless `acknowledgeBookings`, nothing is changed (409 SEATS_HAVE_BOOKINGS).
 */
export const seatMaintenanceRequestSchema = z.object({
  seatIds: z.array(z.uuid()).min(1).max(ROOM_OPS_LIMITS.seatsMax),
  reason: z.string().trim().min(1).max(ROOM_OPS_LIMITS.reasonMax),
  acknowledgeBookings: z.boolean().optional(),
});
export type SeatMaintenanceRequest = z.infer<typeof seatMaintenanceRequestSchema>;

/** `POST …/rooms/:roomId/maintenance/restore`: back on sale wherever still free. */
export const restoreSeatsRequestSchema = z.object({
  seatIds: z.array(z.uuid()).min(1).max(ROOM_OPS_LIMITS.seatsMax),
});
export type RestoreSeatsRequest = z.infer<typeof restoreSeatsRequestSchema>;

/** A seat under maintenance that a booking still holds in a showtime to come. */
export const affectedBookingSchema = z.object({
  showtimeId: z.uuid(),
  startsAt: z.string(),
  movieTitle: z.string(),
  seatId: z.uuid(),
  seatLabel: z.string(),
  bookingId: z.uuid(),
  bookingCode: z.string(),
  /** HELD (payment not finished) or SOLD. */
  seatStatus: z.string(),
});
export type AffectedBooking = z.infer<typeof affectedBookingSchema>;

export const roomMaintenanceSchema = z.object({
  room: z.object({
    id: z.uuid(),
    name: z.string(),
    status: z.enum(RoomStatus),
    statusReason: z.string().nullable(),
    statusUntil: z.string().nullable(),
  }),
  seats: z.array(
    z.object({
      incidentId: z.uuid(),
      seatId: z.uuid(),
      seatLabel: z.string(),
      reason: z.string(),
      since: z.string(),
      openedByName: z.string(),
    }),
  ),
  /** Bookings on maintenance seats to move with UC-M05 (or refund, UC-M04). */
  affected: z.array(affectedBookingSchema),
});
export type RoomMaintenance = z.infer<typeof roomMaintenanceSchema>;

/** One showtime that keeps a room from being closed (UC-M03, MC-17). */
export const upcomingShowtimeSchema = z.object({
  id: z.uuid(),
  startsAt: z.string(),
  movieTitle: z.string(),
  soldCount: z.number().int(),
  heldCount: z.number().int(),
});
export type UpcomingShowtime = z.infer<typeof upcomingShowtimeSchema>;

// ─── Booking case: what a manager sees before refunding / exchanging / reprinting ───

export const bookingCaseSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  status: z.enum(BookingStatus),
  channel: z.enum(SalesChannel),
  customer: z.object({ name: z.string(), email: z.string(), phone: z.string().nullable() }),
  total: z.number().int(),
  confirmedAt: z.string().nullable(),
  showtime: z.object({
    id: z.uuid(),
    startsAt: z.string(),
    endsAt: z.string(),
    movieTitle: z.string(),
    roomName: z.string(),
  }),
  tickets: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      seatLabel: z.string(),
      status: z.enum(TicketStatus),
      checkedInAt: z.string().nullable(),
      /** UC-M06: paper copies printed so far. */
      printCount: z.number().int(),
    }),
  ),
  payments: z.array(
    z.object({
      id: z.uuid(),
      provider: z.enum(PaymentProvider),
      status: z.enum(PaymentStatus),
      amount: z.number().int(),
      txnRef: z.string(),
      processedAt: z.string().nullable(),
    }),
  ),
  /** UC-M04 policy for this booking now. */
  refund: z.object({
    allowed: z.boolean(),
    /** After the start or checked in: TECHNICAL_FAULT or an exception reason is required (2a). */
    needsException: z.boolean(),
    method: z.enum(RefundMethod).nullable(),
    pendingRequestId: z.uuid().nullable(),
  }),
});
export type BookingCase = z.infer<typeof bookingCaseSchema>;

// ─── UC-M04 refunds ───

export const REFUND_LIMITS = { noteMax: 500, exceptionMin: 10 } as const;

/** POS staff (or the manager) asks for a refund of a paid booking of their cinema. */
export const createRefundRequestSchema = z.object({
  bookingCode: z.string().trim().min(1).max(32),
  reason: z.enum(RefundReason),
  note: z.string().trim().max(REFUND_LIMITS.noteMax).optional(),
});
export type CreateRefundRequest = z.infer<typeof createRefundRequestSchema>;

/** The manager approves with their PIN; past the start, an exception reason unless TECHNICAL_FAULT. */
export const approveRefundSchema = managerApprovalSchema.extend({
  exceptionReason: z
    .string()
    .trim()
    .min(REFUND_LIMITS.exceptionMin)
    .max(REFUND_LIMITS.noteMax)
    .optional(),
});
export type ApproveRefund = z.infer<typeof approveRefundSchema>;

export const rejectRefundSchema = z.object({
  note: z.string().trim().min(1).max(REFUND_LIMITS.noteMax),
});
export type RejectRefund = z.infer<typeof rejectRefundSchema>;

export const refundRequestSchema = z.object({
  id: z.uuid(),
  status: z.enum(RefundStatus),
  reason: z.enum(RefundReason),
  note: z.string().nullable(),
  booking: z.object({
    id: z.uuid(),
    code: z.string(),
    status: z.enum(BookingStatus),
    total: z.number().int(),
  }),
  showtime: z.object({ startsAt: z.string(), movieTitle: z.string() }),
  requestedBy: z.string(),
  requestedAt: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  method: z.enum(RefundMethod).nullable(),
  amount: z.number().int().nullable(),
  policyException: z.boolean(),
  exceptionReason: z.string().nullable(),
  pointsReversed: z.number().int(),
  stockReturned: z.boolean(),
});
export type RefundRequestView = z.infer<typeof refundRequestSchema>;

export const RefundErrorCode = {
  BOOKING_NOT_REFUNDABLE: 'BOOKING_NOT_REFUNDABLE',
  /** 2a: past the start (or checked in) without TECHNICAL_FAULT or an exception reason. */
  REFUND_POLICY_VIOLATION: 'REFUND_POLICY_VIOLATION',
  REFUND_REQUEST_NOT_FOUND: 'REFUND_REQUEST_NOT_FOUND',
  REFUND_ALREADY_REQUESTED: 'REFUND_ALREADY_REQUESTED',
} as const;
export type RefundErrorCode = (typeof RefundErrorCode)[keyof typeof RefundErrorCode];

// ─── UC-M05 exchange (showtime and/or seats) ───

export const EXCHANGE_LIMITS = { overrideReasonMax: 300 } as const;

/**
 * `POST …/exchanges`: the whole booking moves to `seatIds` (as many as its tickets) of a
 * showtime of the same cinema. `dryRun` prices it without the PIN or any change.
 */
export const exchangeRequestSchema = z.object({
  bookingCode: z.string().trim().min(1).max(32),
  showtimeId: z.uuid(),
  seatIds: z.array(z.uuid()).min(1).max(20),
  /** Δ > 0 is collected at the counter. */
  paymentMethod: z.enum([PaymentProvider.CASH, PaymentProvider.CARD_POS]).optional(),
  cashReceived: z.number().int().nonnegative().optional(),
  /** 2a: confirm the orphan-seat override with a reason. */
  orphanOverrideReason: z.string().trim().min(1).max(EXCHANGE_LIMITS.overrideReasonMax).optional(),
  dryRun: z.boolean().optional(),
  managerPin: z.string().regex(MANAGER_PIN).optional(),
});
export type ExchangeRequest = z.infer<typeof exchangeRequestSchema>;

export const exchangeResultSchema = z.object({
  dryRun: z.boolean(),
  oldBooking: z.object({ id: z.uuid(), code: z.string() }),
  newBooking: z.object({ id: z.uuid(), code: z.string() }).nullable(),
  /** What the customer paid for the old seats. */
  oldValue: z.number().int(),
  /** The new seats, each with the old seat's audience discount. */
  newValue: z.number().int(),
  /** newValue − oldValue. */
  delta: z.number().int(),
  /** max(delta, 0), taken at the counter. Δ ≤ 0 keeps the value (nothing given back). */
  toCollect: z.number().int(),
  change: z.number().int().nullable(),
  orphanSeatLabels: z.array(z.string()),
  ticketCodes: z.array(z.string()),
});
export type ExchangeResult = z.infer<typeof exchangeResultSchema>;

export const ExchangeErrorCode = {
  BOOKING_NOT_EXCHANGEABLE: 'BOOKING_NOT_EXCHANGEABLE',
  /** A ticket was already scanned at the door. */
  TICKET_CHECKED_IN: 'TICKET_CHECKED_IN',
  SEAT_COUNT_MISMATCH: 'SEAT_COUNT_MISMATCH',
  SEATS_NOT_AVAILABLE: 'SEATS_NOT_AVAILABLE',
  /** 2a: give `orphanOverrideReason`. */
  ORPHAN_SEAT: 'ORPHAN_SEAT',
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  CASH_NOT_ENOUGH: 'CASH_NOT_ENOUGH',
} as const;
export type ExchangeErrorCode = (typeof ExchangeErrorCode)[keyof typeof ExchangeErrorCode];

// ─── UC-M06 reprints and authorized discounts ───

export const REPRINT_LIMITS = { reasonMin: 3, reasonMax: 300 } as const;

/** `POST /staff/bookings/:id/reprint`: the manager approves at the counter (email + PIN). */
export const reprintRequestSchema = managerApprovalSchema.extend({
  reason: z.string().trim().min(REPRINT_LIMITS.reasonMin).max(REPRINT_LIMITS.reasonMax),
});
export type ReprintRequest = z.infer<typeof reprintRequestSchema>;

export const ReprintErrorCode = {
  /** The tickets were printed already: a reprint needs the manager (details.printCount). */
  REPRINT_NEEDS_APPROVAL: 'REPRINT_NEEDS_APPROVAL',
  /** 3a: scanned at the door at details.checkedInAt; never reprinted. */
  TICKET_CHECKED_IN: 'TICKET_CHECKED_IN',
} as const;
export type ReprintErrorCode = (typeof ReprintErrorCode)[keyof typeof ReprintErrorCode];

/** POS checkout: a special discount the manager approves at the counter (UC-M06). */
export const managerDiscountSchema = managerApprovalSchema.extend({
  amount: z.number().int().positive(),
  reason: z.string().trim().min(REPRINT_LIMITS.reasonMin).max(REPRINT_LIMITS.reasonMax),
});
export type ManagerDiscount = z.infer<typeof managerDiscountSchema>;

// ─── UC-M09 payment issues ───

export const PAYMENT_ISSUE_LIMITS = { queryMax: 64, pageSize: 50, maxRangeDays: 31 } as const;

/** `GET /manager/cinemas/:cinemaId/payment-issues`: by reference / booking code / phone, time. */
export const paymentIssueQuerySchema = z.object({
  q: z.string().trim().max(PAYMENT_ISSUE_LIMITS.queryMax).optional(),
  /** ISO instants on the attempt's creation time. */
  from: z.string().optional(),
  to: z.string().optional(),
});
export type PaymentIssueQuery = z.infer<typeof paymentIssueQuerySchema>;

/** One unfinished or doubtful attempt of a booking of the cinema. */
export const paymentIssueSchema = z.object({
  paymentId: z.uuid(),
  provider: z.enum(PaymentProvider),
  status: z.enum(PaymentStatus),
  amount: z.number().int(),
  txnRef: z.string(),
  providerTransactionId: z.string().nullable(),
  responseCode: z.string().nullable(),
  createdAt: z.string(),
  processedAt: z.string().nullable(),
  booking: z.object({
    id: z.uuid(),
    code: z.string(),
    status: z.enum(BookingStatus),
    channel: z.enum(SalesChannel),
    phone: z.string().nullable(),
    customerName: z.string().nullable(),
    movieTitle: z.string(),
    startsAt: z.string(),
  }),
});
export type PaymentIssue = z.infer<typeof paymentIssueSchema>;

/**
 * What asking the gateway did. `confirmed`: paid and seats still free, tickets issued (QR sent).
 * `needs_review`: paid but the seats are gone: refund it (UC-M04). `not_paid`: the gateway's
 * receipt says no money (4a). `early`: the hold still runs, the gateway's own callback decides.
 * `unknown`: no answer to act on. `already_settled`: nothing asked, the stored result stands.
 */
export const PaymentQueryOutcome = {
  CONFIRMED: 'confirmed',
  NEEDS_REVIEW: 'needs_review',
  PAID_TWICE: 'paid_twice',
  NOT_PAID: 'not_paid',
  EARLY: 'early',
  UNKNOWN: 'unknown',
  ALREADY_SETTLED: 'already_settled',
} as const;
export type PaymentQueryOutcome = (typeof PaymentQueryOutcome)[keyof typeof PaymentQueryOutcome];

export const paymentQueryResultSchema = z.object({
  outcome: z.enum(PaymentQueryOutcome),
  /** The gateway's answer as a receipt for the customer; never a signature or a key. */
  receipt: z.object({
    provider: z.enum(PaymentProvider),
    resultCode: z.string().nullable(),
    message: z.string(),
  }),
  payment: paymentIssueSchema,
});
export type PaymentQueryResult = z.infer<typeof paymentQueryResultSchema>;

export const PaymentIssueErrorCode = {
  /** 422: this gateway has no status query here (SePay: transfers arrive by webhook only). */
  GATEWAY_QUERY_UNSUPPORTED: 'GATEWAY_QUERY_UNSUPPORTED',
  /** 503: the gateway's sandbox merchant settings are not configured on this server. */
  GATEWAY_NOT_CONFIGURED: 'GATEWAY_NOT_CONFIGURED',
} as const;
export type PaymentIssueErrorCode =
  (typeof PaymentIssueErrorCode)[keyof typeof PaymentIssueErrorCode];

// ─── UC-M07 inventory ───

export const INVENTORY_LIMITS = {
  reasonMin: 3,
  reasonMax: 300,
  quantityMax: 100_000,
  historyMax: 200,
} as const;

/** One product at the cinema: what is left, the warning level, the pause switch. */
export const inventoryItemSchema = z.object({
  productId: z.uuid(),
  name: z.string(),
  /** Switched off by the admin: not sold anywhere. */
  isActive: z.boolean(),
  stockQuantity: z.number().int(),
  /** Units held by unpaid bookings (already out of stockQuantity). */
  reservedQuantity: z.number().int(),
  minQuantity: z.number().int(),
  lowStock: z.boolean(),
  salePaused: z.boolean(),
});
export type InventoryItem = z.infer<typeof inventoryItemSchema>;

/** Manual moves only; SALE and RETURN are written by the system. */
export const ManualInventoryType = {
  RECEIPT: InventoryTxnType.RECEIPT,
  ADJUSTMENT: InventoryTxnType.ADJUSTMENT,
  WRITE_OFF: InventoryTxnType.WRITE_OFF,
} as const;
export type ManualInventoryType = (typeof ManualInventoryType)[keyof typeof ManualInventoryType];

/**
 * `POST /manager/cinemas/:cinemaId/inventory/movements`. RECEIPT and WRITE_OFF take a positive
 * quantity (added / removed); ADJUSTMENT a signed one (the count found minus the system's).
 */
export const inventoryMovementSchema = z.object({
  productId: z.uuid(),
  type: z.enum(ManualInventoryType),
  quantity: z.number().int().min(-INVENTORY_LIMITS.quantityMax).max(INVENTORY_LIMITS.quantityMax),
  reason: z.string().trim().min(INVENTORY_LIMITS.reasonMin).max(INVENTORY_LIMITS.reasonMax),
});
export type InventoryMovement = z.infer<typeof inventoryMovementSchema>;

/** `PATCH /manager/cinemas/:cinemaId/inventory/:productId`. */
export const inventorySettingsSchema = z.object({
  salePaused: z.boolean().optional(),
  minQuantity: z.number().int().min(0).max(INVENTORY_LIMITS.quantityMax).optional(),
});
export type InventorySettings = z.infer<typeof inventorySettingsSchema>;

export const inventoryTransactionSchema = z.object({
  id: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  type: z.enum(InventoryTxnType),
  quantity: z.number().int(),
  balanceAfter: z.number().int(),
  reason: z.string().nullable(),
  /** null = the system (bookings, counter sales, refunds). */
  actorName: z.string().nullable(),
  reference: z.string().nullable(),
  createdAt: z.string(),
});
export type InventoryTransactionView = z.infer<typeof inventoryTransactionSchema>;

export const InventoryErrorCode = {
  /** 422 (3a): the move would take the stock below 0; `details.stockQuantity`: recount first. */
  STOCK_INSUFFICIENT: 'STOCK_INSUFFICIENT',
  /** 400: RECEIPT / WRITE_OFF need a positive quantity, ADJUSTMENT a non-zero one. */
  INVALID_QUANTITY: 'INVALID_QUANTITY',
} as const;
export type InventoryErrorCode = (typeof InventoryErrorCode)[keyof typeof InventoryErrorCode];

// ─── UC-M08 counter shifts ───

export const POS_SHIFT_LIMITS = {
  floatMax: 100_000_000,
  explanationMin: 5,
  explanationMax: 500,
} as const;

/** `POST /staff/pos-shifts`: open a till with its float. Nothing is sold before one is open. */
export const openPosShiftSchema = z.object({
  cinemaId: z.uuid(),
  openingFloat: z.number().int().min(0).max(POS_SHIFT_LIMITS.floatMax),
});
export type OpenPosShift = z.infer<typeof openPosShiftSchema>;

/** `POST /manager/cinemas/:cinemaId/pos-shifts/:id/close`. */
export const closePosShiftSchema = managerApprovalSchema.extend({
  cashActual: z
    .number()
    .int()
    .min(0)
    .max(POS_SHIFT_LIMITS.floatMax * 10),
  /** Required when the counted cash differs from the system's (6a). */
  explanation: z
    .string()
    .trim()
    .min(POS_SHIFT_LIMITS.explanationMin)
    .max(POS_SHIFT_LIMITS.explanationMax)
    .optional(),
  /** Counted notes by face value; when given, their sum must be cashActual. */
  denominations: z.record(z.string().regex(/^\d+$/), z.number().int().min(0)).optional(),
});
export type ClosePosShift = z.infer<typeof closePosShiftSchema>;

/**
 * `POST /staff/pos-shifts/:id/close-request`: the seller ends their shift with the cash they
 * counted. Nothing more goes into it; the manager then closes it (`closePosShiftSchema`).
 */
export const handOverPosShiftSchema = z.object({
  countedCash: z
    .number()
    .int()
    .min(0)
    .max(POS_SHIFT_LIMITS.floatMax * 10),
  note: z.string().trim().max(POS_SHIFT_LIMITS.explanationMax).optional(),
});
export type HandOverPosShift = z.infer<typeof handOverPosShiftSchema>;

export const posShiftSummarySchema = z.object({
  /** Tickets and snacks paid in cash. */
  cashSales: z.number().int(),
  /** Paid by card / QR at the terminal. */
  cardSales: z.number().int(),
  cashRefunds: z.number().int(),
  /** openingFloat + cashSales − cashRefunds: what the till should hold. */
  cashSystem: z.number().int(),
  transactions: z.number().int(),
  /** Counter payments of bookings (tickets, with the snacks sold with them, and exchange top-ups). */
  ticketOrders: z.number().int(),
  ticketRevenue: z.number().int(),
  /** Snack orders sold on their own (UC-S02). */
  concessionOrders: z.number().int(),
  concessionRevenue: z.number().int(),
  /** UC-M06: what managers took off the counter bookings paid in this shift, and how many. */
  managerDiscount: z.number().int(),
  managerDiscountOrders: z.number().int(),
});
export type PosShiftSummary = z.infer<typeof posShiftSummarySchema>;

/** One sale recorded into a shift, newest first in `PosShiftView.recent`. */
export const posShiftSaleSchema = z.object({
  kind: z.enum(['TICKET', 'CONCESSION']),
  /** Booking code, or snack order code. */
  code: z.string(),
  at: z.string(),
  /** Tickets only. */
  roomName: z.string().nullable(),
  amount: z.number().int(),
  method: z.enum(PaymentProvider),
  /** UC-M06 discount approved by a manager on this booking; 0 for none and for snacks. */
  managerDiscount: z.number().int(),
});
export type PosShiftSale = z.infer<typeof posShiftSaleSchema>;

/** POS_SHIFT_RECENT_LIMIT newest sales of a shift come with the seller's own view. */
export const POS_SHIFT_RECENT_LIMIT = 20;

export const posShiftSchema = z.object({
  id: z.uuid(),
  cinemaId: z.uuid(),
  staff: z.object({ id: z.uuid(), fullName: z.string().nullable() }),
  status: z.enum(PosShiftStatus),
  openingFloat: z.number().int(),
  openedAt: z.string(),
  closeRequestedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  closedByName: z.string().nullable(),
  /** Live for a shift not closed yet; as stored at closing for a closed one. */
  summary: posShiftSummarySchema,
  cashActual: z.number().int().nullable(),
  diff: z.number().int().nullable(),
  explanation: z.string().nullable(),
  cinemaName: z.string(),
  /** What the seller counted when ending the shift; null before. Variance = counted − expected. */
  handover: z
    .object({
      countedCash: z.number().int(),
      expectedCash: z.number().int(),
      variance: z.number().int(),
      note: z.string().nullable(),
    })
    .nullable(),
  /** Newest sales (POS_SHIFT_RECENT_LIMIT) on the seller's own view; empty on the manager's. */
  recent: z.array(posShiftSaleSchema),
});
export type PosShiftView = z.infer<typeof posShiftSchema>;

export const PosShiftErrorCode = {
  POS_SHIFT_NOT_FOUND: 'POS_SHIFT_NOT_FOUND',
  /** 409: this person already has an OPEN shift (one at a time, at any cinema). */
  POS_SHIFT_ALREADY_OPEN: 'POS_SHIFT_ALREADY_OPEN',
  /** 409: a counter sale needs the seller's OPEN shift at this cinema; open one first. */
  POS_SHIFT_REQUIRED: 'POS_SHIFT_REQUIRED',
  /** 409: the shift is CLOSED already (or, for a close request, not OPEN). */
  POS_SHIFT_NOT_OPEN: 'POS_SHIFT_NOT_OPEN',
  /** 422 (6a): the counted cash differs (details.diff, details.cashSystem): explain it. */
  POS_SHIFT_DIFF_NEEDS_EXPLANATION: 'POS_SHIFT_DIFF_NEEDS_EXPLANATION',
  /** 400: the counted notes do not add up to cashActual. */
  POS_SHIFT_DENOMINATIONS_MISMATCH: 'POS_SHIFT_DENOMINATIONS_MISMATCH',
} as const;
export type PosShiftErrorCode = (typeof PosShiftErrorCode)[keyof typeof PosShiftErrorCode];

// ─── UC-M11 cinema performance report ───

/** MC-25: cinema calendar; week = Monday–Sunday. CUSTOM takes from/to (≤ 92 days). */
export const ReportPreset = {
  TODAY: 'TODAY',
  THIS_WEEK: 'THIS_WEEK',
  THIS_MONTH: 'THIS_MONTH',
  CUSTOM: 'CUSTOM',
} as const;
export type ReportPreset = (typeof ReportPreset)[keyof typeof ReportPreset];

export const cinemaPerformanceSchema = z.object({
  preset: z.enum(ReportPreset),
  cinemaName: z.string(),
  /** The sales report of this cinema only (same figures as the admin's, UC-A10). */
  report: salesReportSchema,
  /** Snacks sold at the counter without a ticket, in the range (no movie; not in WEB). */
  concessionRevenue: z.number().int(),
  /** Combo revenue (with counter snacks) per ticket sold; null without tickets. */
  spp: z.number().int().nullable(),
  /** Tickets by the hour the showtime starts (cinema time), 0–23, only hours with sales. */
  peakHours: z.array(z.object({ hour: z.number().int(), tickets: z.number().int() })),
  /** 3a: nothing sold in the range. */
  empty: z.boolean(),
});
export type CinemaPerformance = z.infer<typeof cinemaPerformanceSchema>;

// ─── UC-M12 cinema feedback ───

export const FEEDBACK_LIMITS = {
  contentMin: 10,
  contentMax: 2000,
  noteMin: 3,
  noteMax: 1000,
} as const;

/** `POST /cinema-feedback`: about the cinema of one of the customer's own bookings. */
export const createFeedbackSchema = z.object({
  bookingId: z.uuid(),
  rating: z.number().int().min(1).max(5),
  category: z.enum(FeedbackCategory),
  content: z.string().trim().min(FEEDBACK_LIMITS.contentMin).max(FEEDBACK_LIMITS.contentMax),
});
export type CreateFeedback = z.infer<typeof createFeedbackSchema>;

/** `PATCH /me/cinema-feedback/:id`: the author only, while it is not hidden. */
export const updateFeedbackSchema = createFeedbackSchema.omit({ bookingId: true }).partial();
export type UpdateFeedback = z.infer<typeof updateFeedbackSchema>;

/** A note for respond / resolve / incident / report / hide / moderate. */
export const feedbackNoteSchema = z.object({
  note: z.string().trim().min(FEEDBACK_LIMITS.noteMin).max(FEEDBACK_LIMITS.noteMax),
});
export type FeedbackNote = z.infer<typeof feedbackNoteSchema>;

export const FeedbackModeration = { HIDE: 'HIDE', RESTORE: 'RESTORE' } as const;
export type FeedbackModeration = (typeof FeedbackModeration)[keyof typeof FeedbackModeration];

export const moderateFeedbackSchema = feedbackNoteSchema.extend({
  action: z.enum(FeedbackModeration),
});
export type ModerateFeedback = z.infer<typeof moderateFeedbackSchema>;

/** Public view: what any visitor of the cinema page sees. */
export const publicFeedbackSchema = z.object({
  id: z.uuid(),
  authorName: z.string(),
  rating: z.number().int(),
  category: z.enum(FeedbackCategory),
  content: z.string(),
  response: z.string().nullable(),
  respondedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PublicFeedback = z.infer<typeof publicFeedbackSchema>;

/** The manager's and the admin's view (and the author's own). */
export const cinemaFeedbackSchema = publicFeedbackSchema.extend({
  cinemaId: z.uuid(),
  cinemaName: z.string(),
  bookingCode: z.string(),
  status: z.enum(FeedbackStatus),
  visibility: z.enum(FeedbackVisibility),
  respondedByName: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  facilityIncident: z.boolean(),
  incidentNote: z.string().nullable(),
  reportedAt: z.string().nullable(),
  reportReason: z.string().nullable(),
  hideReason: z.string().nullable(),
  moderatedAt: z.string().nullable(),
  moderationNote: z.string().nullable(),
  updatedAt: z.string(),
});
export type CinemaFeedbackView = z.infer<typeof cinemaFeedbackSchema>;

export const FeedbackErrorCode = {
  FEEDBACK_NOT_FOUND: 'FEEDBACK_NOT_FOUND',
  /** 422: not your booking, not CONFIRMED, or its showtime has not started yet. */
  FEEDBACK_NOT_ALLOWED: 'FEEDBACK_NOT_ALLOWED',
  /** 409: this booking already has a feedback (edit it instead). */
  FEEDBACK_EXISTS: 'FEEDBACK_EXISTS',
  /** 409: hidden feedback cannot be edited; or the moderation step does not apply. */
  FEEDBACK_LOCKED: 'FEEDBACK_LOCKED',
} as const;
export type FeedbackErrorCode = (typeof FeedbackErrorCode)[keyof typeof FeedbackErrorCode];

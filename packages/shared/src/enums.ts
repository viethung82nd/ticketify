/**
 * Domain enums shared by the API and the web app.
 *
 * Each enum must stay identical to the Prisma enum of the same name
 * (apps/api/prisma/schema.prisma); a unit test in apps/api fails if they drift.
 * Pattern: a frozen value object + a union type of its values.
 */

type ValueOf<T> = T[keyof T];

/**
 * STAFF is the ticket checker from before the extended roles (UC-A08) and keeps the rights of
 * TICKET_CHECKER. POS_STAFF and TICKET_CHECKER act only on the rooms in their scope, a CINEMA_MANAGER
 * only on the cinemas they manage (docs/product/multi-cinema.md).
 */
export const Role = {
  USER: 'USER',
  ADMIN: 'ADMIN',
  STAFF: 'STAFF',
  CINEMA_MANAGER: 'CINEMA_MANAGER',
  POS_STAFF: 'POS_STAFF',
  TICKET_CHECKER: 'TICKET_CHECKER',
} as const;
export type Role = ValueOf<typeof Role>;

export const MovieStatus = {
  COMING_SOON: 'COMING_SOON',
  NOW_SHOWING: 'NOW_SHOWING',
  ENDED: 'ENDED',
} as const;
export type MovieStatus = ValueOf<typeof MovieStatus>;

/** Vietnamese film classification (Thông tư 05/2023/TT-BVHTTDL). */
export const AgeRating = { P: 'P', K: 'K', T13: 'T13', T16: 'T16', T18: 'T18', C: 'C' } as const;
export type AgeRating = ValueOf<typeof AgeRating>;

export const SeatType = { STANDARD: 'STANDARD', VIP: 'VIP', COUPLE: 'COUPLE' } as const;
export type SeatType = ValueOf<typeof SeatType>;

export const DayType = { WEEKDAY: 'WEEKDAY', WEEKEND: 'WEEKEND', HOLIDAY: 'HOLIDAY' } as const;
export type DayType = ValueOf<typeof DayType>;

/** Part of the cinema day a showtime starts in (UC-A06); bounds in TIME_SLOT_BOUNDS. */
export const TimeSlot = {
  MORNING: 'MORNING',
  AFTERNOON: 'AFTERNOON',
  PRIME: 'PRIME',
  LATE_NIGHT: 'LATE_NIGHT',
} as const;
export type TimeSlot = ValueOf<typeof TimeSlot>;

/** Projection format of a room (UC-A06 pricing). */
export const RoomFormat = { F2D: 'F2D', F3D: 'F3D', IMAX: 'IMAX', F4DX: 'F4DX' } as const;
export type RoomFormat = ValueOf<typeof RoomFormat>;

/** Where a booking was sold (decision D4); everything before 12/2026 is WEB. */
export const SalesChannel = { WEB: 'WEB', POS: 'POS', KIOSK: 'KIOSK' } as const;
export type SalesChannel = ValueOf<typeof SalesChannel>;

/** Whether customers can book at a cinema (docs/product/multi-cinema.md). */
export const CinemaStatus = { ACTIVE: 'ACTIVE', INACTIVE: 'INACTIVE' } as const;
export type CinemaStatus = ValueOf<typeof CinemaStatus>;

export const ShowtimeStatus = { SCHEDULED: 'SCHEDULED', CANCELLED: 'CANCELLED' } as const;
export type ShowtimeStatus = ValueOf<typeof ShowtimeStatus>;

/**
 * AVAILABLE ──hold──► HELD ──confirm──► SOLD; HELD ──release──► AVAILABLE;
 * AVAILABLE ──staff incident──► BLOCKED ──reopen──► AVAILABLE (UC-S06).
 */
export const ShowtimeSeatStatus = {
  AVAILABLE: 'AVAILABLE',
  HELD: 'HELD',
  SOLD: 'SOLD',
  BLOCKED: 'BLOCKED',
} as const;
export type ShowtimeSeatStatus = ValueOf<typeof ShowtimeSeatStatus>;

/** PENDING ──► CONFIRMED | NEEDS_REVIEW | EXPIRED */
export const BookingStatus = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  NEEDS_REVIEW: 'NEEDS_REVIEW',
  EXPIRED: 'EXPIRED',
  /** UC-M04: cancelled by the cinema, money going back. */
  REFUNDED: 'REFUNDED',
  /** UC-M05: replaced by a new booking. */
  EXCHANGED: 'EXCHANGED',
} as const;
export type BookingStatus = ValueOf<typeof BookingStatus>;

/**
 * One row per payment attempt. PENDING ──► SUCCESS | FAILED | EXPIRED | REFUND_REQUIRED.
 * REFUND_REQUIRED: the gateway took the money, but another attempt had already paid the booking (a
 * booking is paid at most once); it is refunded by hand (week 12).
 */
export const PaymentStatus = {
  PENDING: 'PENDING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
  REFUND_REQUIRED: 'REFUND_REQUIRED',
  /** Refunded by hand outside the system and marked by an admin (decision D2). */
  REFUNDED: 'REFUNDED',
} as const;
export type PaymentStatus = ValueOf<typeof PaymentStatus>;

/**
 * The gateway a payment attempt goes through. Online payments are SePay bank transfers;
 * VNPAY and MOMO are kept only because older rows use them (those gateways were removed 12/2026).
 */
export const PaymentProvider = {
  VNPAY: 'VNPAY',
  MOMO: 'MOMO',
  SEPAY: 'SEPAY',
  /** Cash at the counter (UC-S01/S02). */
  CASH: 'CASH',
  /** Card or transfer on the counter terminal (UC-S01/S02). */
  CARD_POS: 'CARD_POS',
} as const;
export type PaymentProvider = ValueOf<typeof PaymentProvider>;

/** Who a counter ticket was sold to (UC-S04); online tickets are ADULT. */
export const Audience = {
  ADULT: 'ADULT',
  STUDENT: 'STUDENT',
  CHILD_SENIOR: 'CHILD_SENIOR',
} as const;
export type Audience = ValueOf<typeof Audience>;

/** ISSUED ──► CHECKED_IN; ISSUED ──► VOID */
export const TicketStatus = { ISSUED: 'ISSUED', CHECKED_IN: 'CHECKED_IN', VOID: 'VOID' } as const;
export type TicketStatus = ValueOf<typeof TicketStatus>;

/** Internal to the API/worker; shared so the enum check covers every Prisma enum. */
export const OutboxStatus = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  PUBLISHED: 'PUBLISHED',
  FAILED: 'FAILED',
} as const;
export type OutboxStatus = ValueOf<typeof OutboxStatus>;

/**
 * What one SePay bank-transaction webhook amounted to (`sepay_transactions.outcome`). Internal to
 * the API; shared so the enum check covers every Prisma enum. Only SETTLED applied the money to a
 * payment; every other incoming transfer is money on the account that a person must reconcile
 * (docs/operations/sepay-setup.md "Đối soát").
 */
export const SepayTransactionOutcome = {
  /** Handed to `settlePayment`: confirmed, sent to review, or REFUND_REQUIRED (paid twice). */
  SETTLED: 'SETTLED',
  /** Money going out of the account: never settles anything. */
  OUTGOING: 'OUTGOING',
  /** Not our receiving account (nor its VA). */
  WRONG_ACCOUNT: 'WRONG_ACCOUNT',
  /** No Ticketify payment code in the transfer. */
  NO_REFERENCE: 'NO_REFERENCE',
  /** A well-formed payment code that no SePay payment has. */
  UNKNOWN_REFERENCE: 'UNKNOWN_REFERENCE',
  /** The amount differs from the payment's: nothing recorded on the payment. */
  AMOUNT_MISMATCH: 'AMOUNT_MISMATCH',
  /** A second transfer for a payment that was already settled (a different SePay id). */
  DUPLICATE_TRANSFER: 'DUPLICATE_TRANSFER',
} as const;
export type SepayTransactionOutcome = ValueOf<typeof SepayTransactionOutcome>;

/** PERCENT: 1–100 % of the subtotal, optionally capped. FIXED: VND off the subtotal. */
export const VoucherDiscountType = { PERCENT: 'PERCENT', FIXED: 'FIXED' } as const;
export type VoucherDiscountType = ValueOf<typeof VoucherDiscountType>;

/** RESERVED ──► CONSUMED (booking confirmed) | RELEASED (booking expired) */
export const VoucherUsageStatus = {
  RESERVED: 'RESERVED',
  CONSUMED: 'CONSUMED',
  RELEASED: 'RELEASED',
} as const;
export type VoucherUsageStatus = ValueOf<typeof VoucherUsageStatus>;

/** Stock a booking took (UC-A04). RESERVED ──► CONSUMED | RELEASED */
export const StockReservationStatus = {
  RESERVED: 'RESERVED',
  CONSUMED: 'CONSUMED',
  RELEASED: 'RELEASED',
} as const;
export type StockReservationStatus = ValueOf<typeof StockReservationStatus>;

/** UC-M07: one change of a cinema's stock. Manual: RECEIPT, ADJUSTMENT, WRITE_OFF. */
export const InventoryTxnType = {
  RECEIPT: 'RECEIPT',
  ADJUSTMENT: 'ADJUSTMENT',
  WRITE_OFF: 'WRITE_OFF',
  SALE: 'SALE',
  RETURN: 'RETURN',
} as const;
export type InventoryTxnType = ValueOf<typeof InventoryTxnType>;

/** UC-M08: a counter shift. OPEN ──► CLOSE_REQUESTED ──► CLOSED (or OPEN ──► CLOSED). */
export const PosShiftStatus = {
  OPEN: 'OPEN',
  CLOSE_REQUESTED: 'CLOSE_REQUESTED',
  CLOSED: 'CLOSED',
} as const;
export type PosShiftStatus = ValueOf<typeof PosShiftStatus>;

/** UC-M12: what a cinema feedback is about. */
export const FeedbackCategory = {
  SERVICE: 'SERVICE',
  FACILITY: 'FACILITY',
  CLEANLINESS: 'CLEANLINESS',
  OTHER: 'OTHER',
} as const;
export type FeedbackCategory = ValueOf<typeof FeedbackCategory>;

export const FeedbackStatus = {
  OPEN: 'OPEN',
  RESPONDED: 'RESPONDED',
  RESOLVED: 'RESOLVED',
} as const;
export type FeedbackStatus = ValueOf<typeof FeedbackStatus>;

/** VISIBLE ──► HIDE_REQUESTED (manager) ──► HIDDEN | VISIBLE (admin). */
export const FeedbackVisibility = {
  VISIBLE: 'VISIBLE',
  HIDE_REQUESTED: 'HIDE_REQUESTED',
  HIDDEN: 'HIDDEN',
} as const;
export type FeedbackVisibility = ValueOf<typeof FeedbackVisibility>;

/** A movie review (UC-C06). PENDING is held for an admin: the text hit the banned-word list. */
export const ReviewStatus = {
  VISIBLE: 'VISIBLE',
  PENDING: 'PENDING',
  HIDDEN: 'HIDDEN',
} as const;
export type ReviewStatus = ValueOf<typeof ReviewStatus>;

/** What a sellable item is (ROADMAP C.8). */
export const ComboCategory = { COMBO: 'COMBO', DRINK: 'DRINK', SNACK: 'SNACK' } as const;
export type ComboCategory = (typeof ComboCategory)[keyof typeof ComboCategory];

/** Member tier (UC-C02); the order is the rank and a tier never goes down. */
export const MemberTier = {
  MEMBER: 'MEMBER',
  VIP: 'VIP',
  VVIP: 'VVIP',
} as const;
export type MemberTier = (typeof MemberTier)[keyof typeof MemberTier];

/** Why a user's points changed (UC-C02). */
export const LoyaltyReason = {
  EARN: 'EARN',
  REDEEM: 'REDEEM',
  REFUND: 'REFUND',
  EXPIRE: 'EXPIRE',
  ADJUST: 'ADJUST',
} as const;
export type LoyaltyReason = (typeof LoyaltyReason)[keyof typeof LoyaltyReason];

/** Verdict of one line of a gateway statement reconciliation (UC-A09). */
export const ReconciliationLineStatus = {
  RECONCILED: 'RECONCILED',
  MISSING_IN_SYSTEM: 'MISSING_IN_SYSTEM',
  MISSING_IN_STATEMENT: 'MISSING_IN_STATEMENT',
  AMOUNT_MISMATCH: 'AMOUNT_MISMATCH',
} as const;
export type ReconciliationLineStatus = ValueOf<typeof ReconciliationLineStatus>;

/** UC-M10: a shift assignment is never deleted; cancelling keeps the row. */
export const ShiftAssignmentStatus = {
  ACTIVE: 'ACTIVE',
  CANCELLED: 'CANCELLED',
} as const;
export type ShiftAssignmentStatus = ValueOf<typeof ShiftAssignmentStatus>;

/** MC-19: subtitles or dubbing of a showtime (its format is the room's). */
export const ShowtimeAudio = {
  SUBTITLED: 'SUBTITLED',
  DUBBED: 'DUBBED',
  ORIGINAL: 'ORIGINAL',
} as const;
export type ShowtimeAudio = ValueOf<typeof ShowtimeAudio>;

/** UC-M03: whether a room takes new showtimes. */
export const RoomStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  MAINTENANCE: 'MAINTENANCE',
} as const;
export type RoomStatus = ValueOf<typeof RoomStatus>;

export const RefundStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;
export type RefundStatus = ValueOf<typeof RefundStatus>;

export const RefundReason = {
  CUSTOMER_CANCEL: 'CUSTOMER_CANCEL',
  TECHNICAL_FAULT: 'TECHNICAL_FAULT',
  POS_MISTAKE: 'POS_MISTAKE',
  OTHER: 'OTHER',
} as const;
export type RefundReason = ValueOf<typeof RefundReason>;

export const RefundMethod = {
  COUNTER: 'COUNTER',
  PROVIDER: 'PROVIDER',
  NONE: 'NONE',
} as const;
export type RefundMethod = ValueOf<typeof RefundMethod>;

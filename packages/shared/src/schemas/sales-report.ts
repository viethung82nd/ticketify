/**
 * The sales report (UC-A10): revenue split into tickets, combos and voucher discounts, by movie
 * and by day, for a range of cinema days and optional filters, exportable as xlsx and PDF.
 *
 * Revenue is counted as the dashboard counts it: the bookings CONFIRMED in the range, by
 * `confirmedAt` (when the money arrived), each for its `total`. That is exactly the amount of their
 * SUCCESS payments (a payment is always for the booking's total). NEEDS_REVIEW bookings are not
 * revenue (refunded by hand). A second payment of a booking (REFUND_REQUIRED, then REFUNDED once
 * an admin returned it) is money received and owed back: it is shown beside the revenue, never in
 * it.
 */
import { z } from 'zod';
import { RoomFormat, SalesChannel } from '../enums.js';
import { cinemaDateSchema, daysInRange } from './admin-report.js';

export const SALES_REPORT_LIMITS = {
  /** Cinema days per report or export, both ends included. */
  daysMax: 92,
} as const;

/** `GET /admin/reports/sales` (and `.xlsx`, `.pdf`). */
export const salesReportQuerySchema = z
  .object({
    from: cinemaDateSchema,
    to: cinemaDateSchema,
    movieId: z.uuid().optional(),
    roomId: z.uuid().optional(),
    roomFormat: z.enum(RoomFormat).optional(),
    channel: z.enum(SalesChannel).optional(),
  })
  .refine((query) => query.from <= query.to, {
    path: ['to'],
    error: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu',
  })
  .refine((query) => daysInRange(query.from, query.to) <= SALES_REPORT_LIMITS.daysMax, {
    path: ['to'],
    error: `Tối đa ${SALES_REPORT_LIMITS.daysMax} ngày mỗi báo cáo`,
  });
export type SalesReportQuery = z.input<typeof salesReportQuerySchema>;

/** Sums of one group of bookings. `revenue = ticketRevenue + comboRevenue - voucherDiscount`. */
export const salesFiguresSchema = z.object({
  bookings: z.number().int(),
  tickets: z.number().int(),
  ticketRevenue: z.number().int(),
  comboRevenue: z.number().int(),
  voucherDiscount: z.number().int(),
  revenue: z.number().int(),
});
export type SalesFigures = z.infer<typeof salesFiguresSchema>;

export const salesReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  filters: z.object({
    movieId: z.string().nullable(),
    movieTitle: z.string().nullable(),
    roomId: z.string().nullable(),
    roomName: z.string().nullable(),
    roomFormat: z.enum(RoomFormat).nullable(),
    channel: z.enum(SalesChannel).nullable(),
  }),
  totals: salesFiguresSchema.extend({
    /** Second payments returned by an admin (REFUNDED), processed in the range. */
    refunded: z.number().int(),
    /** Second payments still to return (REFUND_REQUIRED), processed in the range. */
    refundOwed: z.number().int(),
  }),
  /**
   * Seats of the showtimes that **start** in the range (CANCELLED ones left out): sold seats over
   * sellable seats, 0–1, or null without a showtime.
   */
  occupancy: z.object({
    showtimes: z.number().int(),
    soldSeats: z.number().int(),
    totalSeats: z.number().int(),
    rate: z.number().nullable(),
  }),
  /** Movies with sales, highest revenue first. */
  byMovie: z.array(salesFiguresSchema.extend({ movieId: z.uuid(), movieTitle: z.string() })),
  /** Every day of the range, oldest first, zeros included. */
  byDay: z.array(salesFiguresSchema.extend({ date: z.string() })),
});
export type SalesReport = z.infer<typeof salesReportSchema>;

export const SALES_CHANNEL_LABELS: Readonly<Record<SalesChannel, string>> = {
  [SalesChannel.WEB]: 'Website',
  [SalesChannel.POS]: 'Quầy',
  [SalesChannel.KIOSK]: 'Kiosk',
};

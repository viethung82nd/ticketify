/**
 * Cinemas, their managers and the per-cinema report (docs/product/multi-cinema.md). Movies, prices, combos
 * and vouchers are shared by every cinema; rooms, showtimes and bookings belong to one.
 */
import { z } from 'zod';
import { CinemaStatus } from '../enums.js';
import { ADMIN_REPORT_LIMITS, cinemaDateSchema, daysInRange } from './admin-report.js';

export const CINEMA_LIMITS = {
  /** Upper-case A–Z, 0–9 and '-' (CHECK cinemas_code_check). */
  codePattern: /^[A-Z0-9-]{2,20}$/,
  nameMax: 100,
  addressMax: 300,
  cityMax: 50,
  phoneMax: 20,
  emailMax: 254,
  /** CHECK cinemas_closing_minutes_check: 10:00 to 06:00 the next morning. */
  closingMinutesMin: 600,
  closingMinutesMax: 1800,
  closingMinutesDefault: 1440,
} as const;

const required = (label: string, max: number) =>
  z
    .string({ error: `Vui lòng nhập ${label}` })
    .trim()
    .min(1, { error: `Vui lòng nhập ${label}` })
    .max(max, { error: `${label[0]!.toUpperCase()}${label.slice(1)} tối đa ${max} ký tự` });

/** Upper-cased before the pattern is checked, so `q1-hcm` is accepted as `Q1-HCM`. */
export const cinemaCodeSchema = z
  .string({ error: 'Vui lòng nhập mã rạp' })
  .trim()
  .toUpperCase()
  .regex(CINEMA_LIMITS.codePattern, {
    error: 'Mã rạp gồm 2–20 ký tự A–Z, 0–9 hoặc dấu gạch ngang',
  });

/** A switchboard or mobile number; `null` removes it. */
const cinemaPhoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9 +().-]{6,20}$/, { error: 'Số điện thoại không hợp lệ' })
  .nullable();

const cinemaEmailSchema = z
  .email({ error: 'Email không hợp lệ' })
  .max(CINEMA_LIMITS.emailMax)
  .nullable();

const cinemaFields = {
  name: required('tên rạp', CINEMA_LIMITS.nameMax),
  address: required('địa chỉ', CINEMA_LIMITS.addressMax),
  /** Left out: the default city on a create, unchanged on an update. */
  city: required('thành phố', CINEMA_LIMITS.cityMax).optional(),
  phone: cinemaPhoneSchema.optional(),
  email: cinemaEmailSchema.optional(),
  /** Closing time, minutes after 00:00 of the cinema day (1440 = midnight, 1500 = 01:00). */
  closingMinutes: z
    .number()
    .int()
    .min(CINEMA_LIMITS.closingMinutesMin)
    .max(CINEMA_LIMITS.closingMinutesMax)
    .optional(),
};

/**
 * `POST /admin/cinemas`. With `managerId` the cinema opens ACTIVE with that manager; without one it
 * starts INACTIVE until a manager is assigned and it is activated.
 */
export const createCinemaRequestSchema = z.object({
  code: cinemaCodeSchema,
  ...cinemaFields,
  managerId: z.uuid().optional(),
});
export type CreateCinemaRequest = z.infer<typeof createCinemaRequestSchema>;

/** `PATCH /admin/cinemas/:id`: contact details. The code never changes. */
export const updateCinemaRequestSchema = z.object(cinemaFields).partial();
export type UpdateCinemaRequest = z.infer<typeof updateCinemaRequestSchema>;

/** `PATCH /admin/cinemas/:id/status`. ACTIVE needs an active manager. */
export const setCinemaStatusRequestSchema = z.object({ status: z.enum(CinemaStatus) });
export type SetCinemaStatusRequest = z.infer<typeof setCinemaStatusRequestSchema>;

/** `PUT /admin/cinemas/:id/manager`: assign, or replace the current manager. */
export const assignCinemaManagerRequestSchema = z.object({
  userId: z.uuid({ error: 'Vui lòng chọn người quản lý' }),
});
export type AssignCinemaManagerRequest = z.infer<typeof assignCinemaManagerRequestSchema>;

// ─── Responses ───

/** What a room, showtime or booking says about its cinema. */
export const cinemaRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
export type CinemaRef = z.infer<typeof cinemaRefSchema>;

/** `GET /cinemas`, `GET /cinemas/:id`: an ACTIVE cinema as customers see it. */
export const publicCinemaSchema = cinemaRefSchema.extend({
  address: z.string(),
  city: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
});
export type PublicCinema = z.infer<typeof publicCinemaSchema>;

export const cinemaManagerSchema = z.object({
  userId: z.uuid(),
  fullName: z.string(),
  email: z.string(),
  assignedAt: z.string(),
  /** `null` while this person is the manager. */
  unassignedAt: z.string().nullable(),
});
export type CinemaManagerView = z.infer<typeof cinemaManagerSchema>;

/** Admin list, and what a manager sees of the cinemas they run. */
export const adminCinemaSchema = publicCinemaSchema.extend({
  status: z.enum(CinemaStatus),
  /** The active manager; `null` when nobody is in charge. */
  manager: cinemaManagerSchema.nullable(),
  roomCount: z.number().int(),
  /** Minutes after 00:00 of the cinema day (1440 = midnight). */
  closingMinutes: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCinema = z.infer<typeof adminCinemaSchema>;

/** `GET /admin/cinemas/:id`: also every past manager, newest first. */
export const adminCinemaDetailSchema = adminCinemaSchema.extend({
  managerHistory: z.array(cinemaManagerSchema),
});
export type AdminCinemaDetail = z.infer<typeof adminCinemaDetailSchema>;

// ─── Report ───

/**
 * `GET /manager/cinemas/:id/reports?from=&to=`: showtimes starting on those cinema days (default:
 * the last 7, at most 31). Revenue counts the one SUCCESS payment of each CONFIRMED booking.
 */
export const cinemaReportQuerySchema = z
  .object({ from: cinemaDateSchema.optional(), to: cinemaDateSchema.optional() })
  .refine(({ from, to }) => !from || !to || from <= to, {
    error: 'Ngày kết thúc phải từ ngày bắt đầu trở đi',
    path: ['to'],
  })
  .refine(
    ({ from, to }) => !from || !to || daysInRange(from, to) <= ADMIN_REPORT_LIMITS.revenueDaysMax,
    { error: `Tối đa ${ADMIN_REPORT_LIMITS.revenueDaysMax} ngày`, path: ['to'] },
  );
export type CinemaReportQuery = z.infer<typeof cinemaReportQuerySchema>;

export const cinemaReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Bookings of those showtimes, any status. */
  totalBookings: z.number().int(),
  confirmedBookings: z.number().int(),
  /** VND: the SUCCESS payments of CONFIRMED bookings (never a failed, pending or second payment). */
  revenue: z.number().int(),
  /** SCHEDULED showtimes (cancelled ones left out). */
  showtimeCount: z.number().int(),
  soldSeats: z.number().int(),
  /** Seats of those showtimes on sale (BLOCKED seats left out). */
  sellableSeats: z.number().int(),
  /** soldSeats / sellableSeats, 0–1; `null` without any sellable seat. */
  occupancyRate: z.number().nullable(),
});
export type CinemaReport = z.infer<typeof cinemaReportSchema>;

export const CinemaErrorCode = {
  /** 404: no such cinema, or (for a manager) one they do not manage. */
  CINEMA_NOT_FOUND: 'CINEMA_NOT_FOUND',
  /** 409: another cinema has this code. */
  CINEMA_CODE_TAKEN: 'CINEMA_CODE_TAKEN',
  /** 409: ACTIVE needs an active manager; assign one first. */
  CINEMA_HAS_NO_MANAGER: 'CINEMA_HAS_NO_MANAGER',
  /** 409: an ACTIVE cinema keeps a manager; replace them, or deactivate the cinema first. */
  CINEMA_MANAGER_REQUIRED: 'CINEMA_MANAGER_REQUIRED',
  /** 422: the user is not an unlocked CINEMA_MANAGER. */
  NOT_A_CINEMA_MANAGER: 'NOT_A_CINEMA_MANAGER',
  /** 422: the cinema is INACTIVE and takes no new bookings. */
  CINEMA_INACTIVE: 'CINEMA_INACTIVE',
  /** 422: `POST /admin/rooms` without cinemaId while there is more than one cinema. */
  CINEMA_REQUIRED: 'CINEMA_REQUIRED',
  /** 409: the user manages a cinema; unassign them before changing their role. */
  USER_MANAGES_CINEMA: 'USER_MANAGES_CINEMA',
} as const;
export type CinemaErrorCode = (typeof CinemaErrorCode)[keyof typeof CinemaErrorCode];

// ─── Cinema page (ROADMAP C.4) ───

/** One upcoming special showtime of a cinema, with its movie (`GET /cinemas/:id/special-showtimes`). */
export const cinemaSpecialShowtimeSchema = z.object({
  id: z.uuid(),
  startsAt: z.string(),
  endsAt: z.string(),
  room: z.object({ id: z.uuid(), name: z.string() }),
  movie: z.object({ id: z.uuid(), slug: z.string(), title: z.string() }),
});
export type CinemaSpecialShowtime = z.infer<typeof cinemaSpecialShowtimeSchema>;

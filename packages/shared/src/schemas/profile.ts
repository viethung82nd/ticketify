/**
 * The user's own profile, password, email change by OTP, and loyalty points (UC-C02).
 */
import { z } from 'zod';
import { LoyaltyReason, MemberTier } from '../enums.js';
import { AUTH_LIMITS, PHONE_PATTERN } from './auth.js';
import { isIsoDate } from './movie.js';

export const LOYALTY = {
  /** One point per this many VND of a confirmed booking's total, rounded down. */
  vndPerPoint: 1_000,
  /** Points lapse this long after they were earned (recorded; the expiry job is not built yet). */
  pointsValidDays: 365,
  /** Lifetime spend (VND) from which a tier applies. MEMBER is everyone. */
  tierThresholds: { [MemberTier.VIP]: 2_000_000, [MemberTier.VVIP]: 5_000_000 },
  ledgerPageSizeMax: 50,
} as const;

export const OTP_LIMITS = {
  length: 6,
  ttlSeconds: 10 * 60,
  /** Wrong codes allowed per OTP before it is burnt. */
  attemptsMax: 5,
  /** OTPs one user can ask for per window. */
  sendsMax: 3,
  sendWindowSeconds: 15 * 60,
} as const;

/** Tier for a lifetime spend (the tier stored never goes down; this is the floor). */
export function tierFor(lifetimeSpend: number): MemberTier {
  if (lifetimeSpend >= LOYALTY.tierThresholds.VVIP) return MemberTier.VVIP;
  if (lifetimeSpend >= LOYALTY.tierThresholds.VIP) return MemberTier.VIP;
  return MemberTier.MEMBER;
}

/** Points a confirmed booking of `total` VND earns. */
export const pointsFor = (total: number): number => Math.floor(total / LOYALTY.vndPerPoint);

const passwordSchema = z
  .string()
  .min(AUTH_LIMITS.passwordMin, { error: `Mật khẩu cần ít nhất ${AUTH_LIMITS.passwordMin} ký tự` })
  .max(AUTH_LIMITS.passwordMax, { error: `Mật khẩu tối đa ${AUTH_LIMITS.passwordMax} ký tự` });
const currentPasswordSchema = z
  .string()
  .min(1, { error: 'Vui lòng nhập mật khẩu hiện tại' })
  .max(AUTH_LIMITS.passwordMax);

// ─── Requests ───

/**
 * `PATCH /me`. Name and date of birth change freely; a new phone needs the current password
 * (D3: no SMS provider, so no OTP for phones). `phone: null` removes it (password needed too).
 */
export const updateProfileRequestSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, { error: 'Vui lòng nhập họ tên' })
    .max(AUTH_LIMITS.fullNameMax, { error: `Họ tên tối đa ${AUTH_LIMITS.fullNameMax} ký tự` })
    .optional(),
  dateOfBirth: z
    .string()
    .refine(isIsoDate, { error: 'Ngày sinh phải có dạng YYYY-MM-DD' })
    .nullable()
    .optional(),
  phone: z
    .string()
    .trim()
    .regex(PHONE_PATTERN, { error: 'Số điện thoại không hợp lệ' })
    .nullable()
    .optional(),
  /** The default cinema of the schedule; `null` clears it (ROADMAP C.7). */
  favoriteCinemaId: z.uuid().nullable().optional(),
  currentPassword: currentPasswordSchema.optional(),
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

/** `POST /me/password`. Every other session is signed out. */
export const changePasswordRequestSchema = z
  .object({ currentPassword: currentPasswordSchema, newPassword: passwordSchema })
  .refine((value) => value.newPassword !== value.currentPassword, {
    error: 'Mật khẩu mới phải khác mật khẩu hiện tại',
    path: ['newPassword'],
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** `POST /me/email/otp`: mails a code to `newEmail`. */
export const requestEmailChangeSchema = z.object({
  newEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(AUTH_LIMITS.emailMax)
    .pipe(z.email({ error: 'Email không hợp lệ' })),
  currentPassword: currentPasswordSchema,
});
export type RequestEmailChange = z.infer<typeof requestEmailChangeSchema>;

/** `POST /me/email/verify`. */
export const verifyEmailChangeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^[0-9]{${OTP_LIMITS.length}}$`), {
      error: `Mã gồm ${OTP_LIMITS.length} chữ số`,
    }),
});
export type VerifyEmailChange = z.infer<typeof verifyEmailChangeSchema>;

// ─── Responses ───

export const profileSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  favoriteCinemaId: z.string().nullable(),
  tier: z.enum(MemberTier),
  lifetimeSpend: z.number().int(),
  pointsBalance: z.number().int(),
  createdAt: z.string(),
});
export type Profile = z.infer<typeof profileSchema>;

export const pointEntrySchema = z.object({
  id: z.uuid(),
  delta: z.number().int(),
  reason: z.enum(LoyaltyReason),
  bookingId: z.uuid().nullable(),
  bookingCode: z.string().nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PointEntry = z.infer<typeof pointEntrySchema>;

/** `GET /me/points`. */
export const pointsSummarySchema = z.object({
  balance: z.number().int(),
  tier: z.enum(MemberTier),
  lifetimeSpend: z.number().int(),
  /** The next tier and the spend still missing, or `null` at the top. */
  nextTier: z
    .object({ tier: z.enum(MemberTier), threshold: z.number().int(), remaining: z.number().int() })
    .nullable(),
  entries: z.array(pointEntrySchema),
});
export type PointsSummary = z.infer<typeof pointsSummarySchema>;

/** `POST /me/email/otp`. */
export const emailOtpSentSchema = z.object({ expiresAt: z.string() });
export type EmailOtpSent = z.infer<typeof emailOtpSentSchema>;

export const ProfileErrorCode = {
  /** 401-like but 422: the current password is wrong (the session itself is fine). */
  WRONG_PASSWORD: 'WRONG_PASSWORD',
  /** 422: changing the phone needs `currentPassword`. */
  PASSWORD_REQUIRED: 'PASSWORD_REQUIRED',
  /** 409: another account uses this email. */
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  /** 422: no live code (none asked, expired, used or burnt by wrong tries). */
  OTP_INVALID: 'OTP_INVALID',
  /** 429: too many codes asked; `details.retryAfterSeconds`. */
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type ProfileErrorCode = (typeof ProfileErrorCode)[keyof typeof ProfileErrorCode];

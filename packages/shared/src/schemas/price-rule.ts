/**
 * Ticket price rules (UC-A06). A rule prices one seat when a showtime is created; with no rule
 * matching, the seat-type × day-type table (`seat_prices`) still decides. The chosen price is
 * copied into each ShowtimeSeat, so changing rules never reprices a showtime or a paid booking.
 */
import { z } from 'zod';
import { DayType, RoomFormat, SeatType, TimeSlot } from '../enums.js';
import { isIsoDate } from './movie.js';
import { formatVnd, PRICING_LIMITS } from './pricing.js';

export const PRICE_RULE_LIMITS = {
  nameMax: 80,
  priorityMin: 0,
  priorityMax: 1000,
} as const;

/**
 * Start (inclusive) of each slot on the cinema's wall clock, `HH:mm`. A slot runs until the next
 * one starts; LATE_NIGHT wraps past midnight until MORNING. The slot of a showtime is the slot
 * its start falls in.
 */
export const TIME_SLOT_BOUNDS: Readonly<Record<TimeSlot, string>> = {
  [TimeSlot.MORNING]: '06:00',
  [TimeSlot.AFTERNOON]: '12:00',
  [TimeSlot.PRIME]: '17:00',
  [TimeSlot.LATE_NIGHT]: '22:00',
};

export const TIME_SLOT_ORDER: readonly TimeSlot[] = [
  TimeSlot.MORNING,
  TimeSlot.AFTERNOON,
  TimeSlot.PRIME,
  TimeSlot.LATE_NIGHT,
];

/** Slot of a wall-clock time `HH:mm` (cinema time zone). */
export function timeSlotOf(time: string): TimeSlot {
  if (time >= TIME_SLOT_BOUNDS.LATE_NIGHT || time < TIME_SLOT_BOUNDS.MORNING) {
    return TimeSlot.LATE_NIGHT;
  }
  if (time >= TIME_SLOT_BOUNDS.PRIME) return TimeSlot.PRIME;
  if (time >= TIME_SLOT_BOUNDS.AFTERNOON) return TimeSlot.AFTERNOON;
  return TimeSlot.MORNING;
}

/** Day of the week of a rule (ROADMAP C.3): 0 = Sunday … 6 = Saturday, as `Date#getDay()`. */
export const DAY_OF_WEEK_MIN = 0;
export const DAY_OF_WEEK_MAX = 6;

/** What a seat of a showtime is priced by. */
export interface PriceContext {
  /** The cinema of the showtime's room. */
  cinemaId: string;
  /** Day of the week of the start's cinema day, 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  /** Pricing the member (online) price: members-only rules match too (ROADMAP C.3b). */
  member: boolean;
  roomFormat: RoomFormat;
  seatType: SeatType;
  dayType: DayType;
  timeSlot: TimeSlot;
  /** Cinema day of the showtime's start, `YYYY-MM-DD`. */
  date: string;
}

/** The fields of a rule the choice needs (structural, so callers need no zod). */
export interface RuleCandidate {
  id: string;
  cinemaId: string | null;
  dayOfWeek: number | null;
  membersOnly: boolean;
  roomFormat: RoomFormat | null;
  seatType: SeatType | null;
  dayType: DayType | null;
  timeSlot: TimeSlot | null;
  priority: number;
  validFrom: string;
  validTo: string | null;
  isActive: boolean;
  price: number;
}

const conditionsMatch = <T extends RuleCandidate>(rule: T, ctx: PriceContext): boolean =>
  (rule.cinemaId === null || rule.cinemaId === ctx.cinemaId) &&
  (rule.dayOfWeek === null || rule.dayOfWeek === ctx.dayOfWeek) &&
  (!rule.membersOnly || ctx.member) &&
  (rule.roomFormat === null || rule.roomFormat === ctx.roomFormat) &&
  (rule.seatType === null || rule.seatType === ctx.seatType) &&
  (rule.dayType === null || rule.dayType === ctx.dayType) &&
  (rule.timeSlot === null || rule.timeSlot === ctx.timeSlot);

/**
 * How many of the seven conditions the rule names (more = more specific). Members only counts,
 * so for members it beats the same rule for everyone.
 */
export const specificityOf = (rule: RuleCandidate): number =>
  (rule.membersOnly ? 1 : 0) +
  [
    rule.cinemaId,
    rule.dayOfWeek,
    rule.roomFormat,
    rule.seatType,
    rule.dayType,
    rule.timeSlot,
  ].filter((value) => value !== null).length;

/**
 * The rule that prices a seat in `ctx`, or `undefined` (then `seat_prices` decides). Active,
 * in its date range, every named condition equal; highest priority first, then the most specific;
 * a remaining tie (only possible between rules with different conditions) goes to the smallest
 * id, so the answer never depends on row order.
 */
export function pickPriceRule<T extends RuleCandidate>(
  rules: readonly T[],
  ctx: PriceContext,
): T | undefined {
  let best: T | undefined;
  for (const rule of rules) {
    if (!rule.isActive || !conditionsMatch(rule, ctx)) continue;
    if (rule.validFrom > ctx.date || (rule.validTo !== null && rule.validTo < ctx.date)) continue;
    if (
      best === undefined ||
      rule.priority > best.priority ||
      (rule.priority === best.priority && specificityOf(rule) > specificityOf(best)) ||
      (rule.priority === best.priority &&
        specificityOf(rule) === specificityOf(best) &&
        rule.id < best.id)
    ) {
      best = rule;
    }
  }
  return best;
}

// ─── Requests ───

const priceRangeMessage = `Giá từ ${formatVnd(PRICING_LIMITS.priceMin)} ₫ đến ${formatVnd(PRICING_LIMITS.priceMax)} ₫`;

const isoDate = (label: string) =>
  z.string({ error: `Vui lòng chọn ${label}` }).refine(isIsoDate, {
    error: `${label[0]?.toUpperCase() ?? ''}${label.slice(1)} phải có dạng YYYY-MM-DD`,
  });

const priceRuleFields = {
  name: z
    .string({ error: 'Vui lòng đặt tên luật' })
    .trim()
    .min(1, { error: 'Vui lòng đặt tên luật' })
    .max(PRICE_RULE_LIMITS.nameMax, { error: `Tên tối đa ${PRICE_RULE_LIMITS.nameMax} ký tự` }),
  /**
   * Only showtimes at this cinema (ROADMAP C.3); null = every cinema. Left out: every cinema on a
   * create, unchanged on an update.
   */
  cinemaId: z.uuid().nullish(),
  /** Only on this day of the week, 0 = Sunday … 6 = Saturday; null = any day (left out: as above). */
  dayOfWeek: z.number().int().min(DAY_OF_WEEK_MIN).max(DAY_OF_WEEK_MAX).nullish(),
  /**
   * Prices only the member price, which online sales charge (ROADMAP C.3b). Left out: false on a
   * create, unchanged on an update.
   */
  membersOnly: z.boolean().optional(),
  roomFormat: z.enum(RoomFormat).nullable(),
  seatType: z.enum(SeatType).nullable(),
  dayType: z.enum(DayType).nullable(),
  timeSlot: z.enum(TimeSlot).nullable(),
  price: z
    .number({ error: 'Vui lòng nhập giá' })
    .int({ error: 'Giá phải là số nguyên (VND)' })
    .min(PRICING_LIMITS.priceMin, { error: priceRangeMessage })
    .max(PRICING_LIMITS.priceMax, { error: priceRangeMessage }),
  priority: z.number().int().min(PRICE_RULE_LIMITS.priorityMin).max(PRICE_RULE_LIMITS.priorityMax),
  validFrom: isoDate('ngày bắt đầu'),
  validTo: isoDate('ngày kết thúc').nullable(),
  isActive: z.boolean(),
};

const validRange = (value: { validFrom?: string; validTo?: string | null }) =>
  !value.validFrom || !value.validTo || value.validTo >= value.validFrom;
const validRangeIssue = { error: 'Ngày kết thúc phải từ ngày bắt đầu trở đi', path: ['validTo'] };

/** `POST /admin/price-rules`. */
export const priceRuleRequestSchema = z.object(priceRuleFields).refine(validRange, validRangeIssue);
export type PriceRuleRequest = z.infer<typeof priceRuleRequestSchema>;

/** `PATCH /admin/price-rules/:id`: any subset; the merged rule must still be valid. */
export const updatePriceRuleRequestSchema = z
  .object(priceRuleFields)
  .partial()
  .refine(validRange, validRangeIssue);
export type UpdatePriceRuleRequest = z.infer<typeof updatePriceRuleRequestSchema>;

// ─── Responses ───

export const priceRuleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  cinemaId: z.uuid().nullable(),
  dayOfWeek: z.number().int().nullable(),
  membersOnly: z.boolean(),
  roomFormat: z.enum(RoomFormat).nullable(),
  seatType: z.enum(SeatType).nullable(),
  dayType: z.enum(DayType).nullable(),
  timeSlot: z.enum(TimeSlot).nullable(),
  price: z.number().int(),
  priority: z.number().int(),
  validFrom: z.string(),
  validTo: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PriceRule = z.infer<typeof priceRuleSchema>;

/** One seat type's price for a planned showtime, and where it comes from. */
export const seatTypePriceSchema = z.object({
  seatType: z.enum(SeatType),
  price: z.number().int(),
  /** The rule that set it, or `null` when the seat-type × day-type table did. */
  ruleId: z.uuid().nullable(),
  ruleName: z.string().nullable(),
  /** Price online (members, ROADMAP C.3b); `null` = same as `price`. */
  memberPrice: z.number().int().nullable(),
  /** The members-only rule behind `memberPrice`, when it is not `null`. */
  memberRuleName: z.string().nullable(),
});
export type SeatTypePrice = z.infer<typeof seatTypePriceSchema>;

/** Machine-readable `code` values of price-rule API errors. */
export const PriceRuleErrorCode = {
  PRICE_RULE_NOT_FOUND: 'PRICE_RULE_NOT_FOUND',
  /**
   * 409: another active rule with the same conditions and priority applies on some of the same
   * days (`price_rules_no_overlap`); change the priority or the dates.
   */
  PRICE_RULE_CONFLICT: 'PRICE_RULE_CONFLICT',
  /** 422: after merging the update, valid_to is before valid_from. */
  INVALID_DATE_RANGE: 'INVALID_DATE_RANGE',
} as const;
export type PriceRuleErrorCode = (typeof PriceRuleErrorCode)[keyof typeof PriceRuleErrorCode];

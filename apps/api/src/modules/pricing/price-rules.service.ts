import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type DayType,
  type PriceContext,
  type PriceRule as PriceRuleView,
  PriceRuleErrorCode,
  pickPriceRule,
  type RoomFormat,
  type SeatType,
  type SeatTypePrice,
  type TimeSlot,
} from '@ticketify/shared';
import { formatIsoDate, parseIsoDate } from '../../common/calendar-date';
import { apiException } from '../../common/errors/api-error';
import { cinemaNotFound } from '../cinemas/cinemas.service';
import type { PriceRule, Prisma } from '../../generated/prisma/client';
import {
  isConstraintViolation,
  isPrismaError,
  PrismaErrorCode,
  SQLSTATE,
} from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { PriceRuleDto, UpdatePriceRuleDto } from './dto/price-rule.dto';
import { PricingService } from './pricing.service';

type Db = PrismaService | Prisma.TransactionClient;

const NO_OVERLAP = { sqlState: SQLSTATE.exclusionViolation, constraint: 'price_rules_no_overlap' };

const notFound = () =>
  apiException(
    HttpStatus.NOT_FOUND,
    PriceRuleErrorCode.PRICE_RULE_NOT_FOUND,
    'Price rule not found',
  );

const conflict = () =>
  apiException(
    HttpStatus.CONFLICT,
    PriceRuleErrorCode.PRICE_RULE_CONFLICT,
    'Another active rule with the same conditions and priority applies on some of these days',
  );

const invalidRange = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    PriceRuleErrorCode.INVALID_DATE_RANGE,
    'validTo must not be before validFrom',
    { field: 'validTo' },
  );

export const toPriceRuleView = (rule: PriceRule): PriceRuleView => ({
  id: rule.id,
  name: rule.name,
  cinemaId: rule.cinemaId,
  dayOfWeek: rule.dayOfWeek,
  membersOnly: rule.membersOnly,
  roomFormat: rule.roomFormat,
  seatType: rule.seatType,
  dayType: rule.dayType,
  timeSlot: rule.timeSlot,
  price: rule.price,
  priority: rule.priority,
  validFrom: formatIsoDate(rule.validFrom),
  validTo: rule.validTo ? formatIsoDate(rule.validTo) : null,
  isActive: rule.isActive,
  createdAt: rule.createdAt.toISOString(),
  updatedAt: rule.updatedAt.toISOString(),
});

/** What a showtime's seats are priced by, apart from the seat type. */
export interface ShowtimePriceContext {
  /** The cinema of the showtime's room. */
  cinemaId: string;
  /** Day of the week of the start's cinema day, 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  roomFormat: RoomFormat;
  dayType: DayType;
  timeSlot: TimeSlot;
  /** Cinema day of the start, `YYYY-MM-DD`. */
  date: string;
}

/**
 * Price rules (UC-A06): CRUD for the admin, and the price of each seat type for a showtime.
 * Ties are refused by the exclusion constraint `price_rules_no_overlap`, not by a read-then-write
 * check, so two concurrent saves can never both succeed.
 */
@Injectable()
export class PriceRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
  ) {}

  /** Newest validity first, then by priority (highest first). */
  async list(): Promise<PriceRuleView[]> {
    const rules = await this.prisma.priceRule.findMany({
      orderBy: [{ validFrom: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
    });
    return rules.map(toPriceRuleView);
  }

  async create(dto: PriceRuleDto): Promise<PriceRuleView> {
    if (dto.validTo && dto.validTo < dto.validFrom) throw invalidRange();
    await this.assertCinema(dto.cinemaId);
    try {
      const rule = await this.prisma.priceRule.create({
        data: {
          name: dto.name,
          cinemaId: dto.cinemaId ?? null,
          dayOfWeek: dto.dayOfWeek ?? null,
          membersOnly: dto.membersOnly ?? false,
          roomFormat: dto.roomFormat,
          seatType: dto.seatType,
          dayType: dto.dayType,
          timeSlot: dto.timeSlot,
          price: dto.price,
          priority: dto.priority,
          validFrom: parseIsoDate(dto.validFrom),
          validTo: dto.validTo ? parseIsoDate(dto.validTo) : null,
          isActive: dto.isActive,
        },
      });
      return toPriceRuleView(rule);
    } catch (error) {
      if (isConstraintViolation(error, NO_OVERLAP)) throw conflict();
      throw error;
    }
  }

  async update(id: string, dto: UpdatePriceRuleDto): Promise<PriceRuleView> {
    await this.assertCinema(dto.cinemaId);
    try {
      const rule = await this.prisma.$transaction(async (tx) => {
        const current = await tx.priceRule.findUnique({ where: { id } });
        if (!current) throw notFound();
        const validFrom = dto.validFrom ?? formatIsoDate(current.validFrom);
        const validTo =
          dto.validTo === undefined
            ? current.validTo && formatIsoDate(current.validTo)
            : dto.validTo;
        if (validTo && validTo < validFrom) throw invalidRange();
        return tx.priceRule.update({
          where: { id },
          data: {
            name: dto.name,
            cinemaId: dto.cinemaId,
            dayOfWeek: dto.dayOfWeek,
            membersOnly: dto.membersOnly,
            roomFormat: dto.roomFormat,
            seatType: dto.seatType,
            dayType: dto.dayType,
            timeSlot: dto.timeSlot,
            price: dto.price,
            priority: dto.priority,
            validFrom: dto.validFrom === undefined ? undefined : parseIsoDate(dto.validFrom),
            validTo:
              dto.validTo === undefined ? undefined : dto.validTo && parseIsoDate(dto.validTo),
            isActive: dto.isActive,
          },
        });
      });
      return toPriceRuleView(rule);
    } catch (error) {
      if (isConstraintViolation(error, NO_OVERLAP)) throw conflict();
      throw error;
    }
  }

  /** 404 CINEMA_NOT_FOUND when a rule names a cinema that does not exist (cinemas are never deleted). */
  private async assertCinema(cinemaId: string | null | undefined): Promise<void> {
    if (cinemaId && (await this.prisma.cinema.count({ where: { id: cinemaId } })) === 0) {
      throw cinemaNotFound();
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.prisma.priceRule.delete({ where: { id } });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.recordNotFound)) throw notFound();
      throw error;
    }
  }

  /**
   * Price of each of `seatTypes` for a showtime in `ctx`: the winning rule (`pickPriceRule`), or
   * the seat-type × day-type price when no rule matches; and the member price, picked the same
   * way with members-only rules allowed (ROADMAP C.3b). Reads the rules once.
   */
  async pricesFor(
    seatTypes: Iterable<SeatType>,
    ctx: ShowtimePriceContext,
    db: Db = this.prisma,
  ): Promise<Map<SeatType, SeatTypePrice>> {
    const day = parseIsoDate(ctx.date);
    const rules = await db.priceRule.findMany({
      where: {
        isActive: true,
        validFrom: { lte: day },
        OR: [{ validTo: null }, { validTo: { gte: day } }],
      },
    });
    const candidates = rules.map((rule) => ({
      ...rule,
      validFrom: formatIsoDate(rule.validFrom),
      validTo: rule.validTo && formatIsoDate(rule.validTo),
    }));

    const prices = new Map<SeatType, SeatTypePrice>();
    for (const seatType of new Set(seatTypes)) {
      const full: PriceContext = { ...ctx, seatType, member: false };
      const rule = pickPriceRule(candidates, full);
      const price = rule?.price ?? (await this.pricing.priceFor(seatType, ctx.dayType, db));
      // Only a members-only rule can make the two differ: without one both picks are the same.
      const memberRule = pickPriceRule(candidates, { ...full, member: true });
      const differs = memberRule?.membersOnly === true && memberRule.price !== price;
      prices.set(seatType, {
        seatType,
        price,
        ruleId: rule?.id ?? null,
        ruleName: rule?.name ?? null,
        memberPrice: differs ? memberRule.price : null,
        memberRuleName: differs ? memberRule.name : null,
      });
    }
    return prices;
  }
}

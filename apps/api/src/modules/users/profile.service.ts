import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  AuthErrorCode,
  CinemaErrorCode,
  CinemaStatus,
  type EmailOtpSent,
  LOYALTY,
  MemberTier,
  OTP_LIMITS,
  type PointsSummary,
  type Profile,
  ProfileErrorCode,
} from '@ticketify/shared';
import { formatIsoDate, parseIsoDate } from '../../common/calendar-date';
import { apiException } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import type { User } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { Mailer } from '../../infra/mailer/mailer';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PasswordHasher } from '../auth/password/password-hasher';
import type {
  ChangePasswordDto,
  SetManagerPinDto,
  RequestEmailChangeDto,
  UpdateProfileDto,
  VerifyEmailChangeDto,
} from './dto/profile.dto';

const userNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, AuthErrorCode.USER_NOT_FOUND, 'User not found');
const wrongPassword = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ProfileErrorCode.WRONG_PASSWORD,
    'The current password is wrong',
    { field: 'currentPassword' },
  );
const passwordRequired = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ProfileErrorCode.PASSWORD_REQUIRED,
    'Changing the phone number needs the current password',
    { field: 'currentPassword' },
  );
const emailTaken = () =>
  apiException(HttpStatus.CONFLICT, ProfileErrorCode.EMAIL_TAKEN, 'Email already in use', {
    field: 'newEmail',
  });
const otpInvalid = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ProfileErrorCode.OTP_INVALID,
    'The code is wrong, expired or already used; ask for a new one',
  );

export const emailOtpRateKey = (userId: string): string => `rl:email-otp:user:${userId}`;

/** sha256 of the OTP id and code: the code never sits in the database. */
const codeHash = (otpId: string, code: string): string =>
  createHash('sha256').update(`${otpId}:${code}`).digest('hex');

const NEXT_TIER: Partial<Record<MemberTier, MemberTier>> = {
  [MemberTier.MEMBER]: MemberTier.VIP,
  [MemberTier.VIP]: MemberTier.VVIP,
};

export function toProfile(user: User): Profile {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    dateOfBirth: user.dateOfBirth ? formatIsoDate(user.dateOfBirth) : null,
    favoriteCinemaId: user.favoriteCinemaId,
    tier: user.tier,
    lifetimeSpend: user.lifetimeSpend,
    pointsBalance: user.pointsBalance,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * The user's own account (UC-C02): profile, password, email change by OTP (D3: email only) and
 * the points ledger. Points are earned in `awardPoints` when a booking is confirmed.
 */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly hasher: PasswordHasher,
    private readonly mailer: Mailer,
    private readonly rateLimit: RateLimitService,
  ) {}

  async profile(userId: string): Promise<Profile> {
    return toProfile(await this.user(userId));
  }

  async update(userId: string, dto: UpdateProfileDto): Promise<Profile> {
    const user = await this.user(userId);
    if (dto.phone !== undefined && dto.phone !== user.phone) {
      if (!dto.currentPassword) throw passwordRequired();
      await this.checkPassword(user, dto.currentPassword);
    }
    if (dto.favoriteCinemaId) {
      const cinema = await this.prisma.cinema.count({
        where: { id: dto.favoriteCinemaId, status: CinemaStatus.ACTIVE },
      });
      if (cinema === 0) {
        throw apiException(
          HttpStatus.NOT_FOUND,
          CinemaErrorCode.CINEMA_NOT_FOUND,
          'Cinema not found',
        );
      }
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        favoriteCinemaId: dto.favoriteCinemaId,
        fullName: dto.fullName,
        phone: dto.phone,
        dateOfBirth:
          dto.dateOfBirth === undefined
            ? undefined
            : dto.dateOfBirth === null
              ? null
              : parseIsoDate(dto.dateOfBirth),
      },
    });
    return toProfile(updated);
  }

  /** New password; every refresh token of the user is revoked (other devices sign in again). */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.user(userId);
    await this.checkPassword(user, dto.currentPassword);
    const passwordHash = await this.hasher.hash(dto.newPassword);
    const now = this.clock.now();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
  }

  /** MC-5: sets the manager's approval PIN; the current password proves who asks. */
  async setManagerPin(userId: string, dto: SetManagerPinDto): Promise<void> {
    const user = await this.user(userId);
    await this.checkPassword(user, dto.currentPassword);
    const managerPinHash = await this.hasher.hash(dto.pin);
    await this.prisma.user.update({ where: { id: userId }, data: { managerPinHash } });
  }

  /**
   * Mails a 6-digit code to the new address. Earlier codes of the user stop working (only the
   * newest one counts). At most `OTP_LIMITS.sendsMax` per window, so the endpoint cannot be used
   * to flood someone's inbox.
   */
  async requestEmailChange(userId: string, dto: RequestEmailChangeDto): Promise<EmailOtpSent> {
    const user = await this.user(userId);
    await this.checkPassword(user, dto.currentPassword);
    if (dto.newEmail !== user.email) {
      const other = await this.prisma.user.findUnique({ where: { email: dto.newEmail } });
      if (other) throw emailTaken();
    }
    const limit = await this.rateLimit.hit(
      emailOtpRateKey(userId),
      OTP_LIMITS.sendsMax,
      OTP_LIMITS.sendWindowSeconds,
    );
    if (!limit.allowed) {
      throw apiException(
        HttpStatus.TOO_MANY_REQUESTS,
        ProfileErrorCode.TOO_MANY_ATTEMPTS,
        'Too many codes asked; try again later',
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + OTP_LIMITS.ttlSeconds * 1000);
    const code = String(randomInt(0, 10 ** OTP_LIMITS.length)).padStart(OTP_LIMITS.length, '0');
    await this.prisma.$transaction(async (tx) => {
      await tx.emailOtp.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      });
      const otp = await tx.emailOtp.create({
        data: { userId, newEmail: dto.newEmail, codeHash: '', expiresAt, createdAt: now },
      });
      await tx.emailOtp.update({
        where: { id: otp.id },
        data: { codeHash: codeHash(otp.id, code) },
      });
    });
    const minutes = OTP_LIMITS.ttlSeconds / 60;
    await this.mailer.send({
      to: dto.newEmail,
      subject: `Mã xác nhận đổi email Ticketify: ${code}`,
      text: `Mã xác nhận của bạn là ${code}. Mã có hiệu lực ${minutes} phút. Nếu bạn không yêu cầu đổi email, hãy bỏ qua thư này.`,
      html: `<p>Mã xác nhận của bạn là <strong style="font-size:20px;letter-spacing:4px">${code}</strong>.</p><p>Mã có hiệu lực ${minutes} phút. Nếu bạn không yêu cầu đổi email, hãy bỏ qua thư này.</p>`,
    });
    this.logger.log(`Email change code sent for user ${userId}`);
    return { expiresAt: expiresAt.toISOString() };
  }

  /**
   * Checks the code of the newest live OTP. A wrong code counts an attempt (in its own
   * statement, so it sticks); `attemptsMax` wrong codes burn the OTP. The right one changes the
   * email and is consumed, in one transaction.
   */
  async verifyEmailChange(userId: string, dto: VerifyEmailChangeDto): Promise<Profile> {
    const now = this.clock.now();
    const otp = await this.prisma.emailOtp.findFirst({
      where: { userId, consumedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp || otp.attempts >= OTP_LIMITS.attemptsMax) throw otpInvalid();
    const given = Buffer.from(codeHash(otp.id, dto.code), 'hex');
    const expected = Buffer.from(otp.codeHash, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      await this.prisma.emailOtp.updateMany({
        where: { id: otp.id, consumedAt: null },
        data: { attempts: { increment: 1 } },
      });
      throw otpInvalid();
    }
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const consumed = await tx.emailOtp.updateMany({
          where: { id: otp.id, consumedAt: null, attempts: { lt: OTP_LIMITS.attemptsMax } },
          data: { consumedAt: now },
        });
        if (consumed.count === 0) throw otpInvalid();
        return tx.user.update({ where: { id: userId }, data: { email: otp.newEmail } });
      });
      return toProfile(user);
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw emailTaken();
      throw error;
    }
  }

  async points(userId: string, limit: number = LOYALTY.ledgerPageSizeMax): Promise<PointsSummary> {
    const user = await this.user(userId);
    const entries = await this.prisma.loyaltyPointLedger.findMany({
      where: { userId },
      include: { booking: { select: { code: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const next = NEXT_TIER[user.tier];
    const threshold = next ? LOYALTY.tierThresholds[next as 'VIP' | 'VVIP'] : undefined;
    return {
      balance: user.pointsBalance,
      tier: user.tier,
      lifetimeSpend: user.lifetimeSpend,
      nextTier:
        next && threshold !== undefined
          ? { tier: next, threshold, remaining: Math.max(threshold - user.lifetimeSpend, 0) }
          : null,
      entries: entries.map((entry) => ({
        id: entry.id,
        delta: entry.delta,
        reason: entry.reason,
        bookingId: entry.bookingId,
        bookingCode: entry.booking?.code ?? null,
        expiresAt: entry.expiresAt?.toISOString() ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  // ─── Helpers ───

  private async user(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw userNotFound();
    return user;
  }

  private async checkPassword(user: User, password: string): Promise<void> {
    if (!(await this.hasher.matches(user.passwordHash, password))) throw wrongPassword();
  }
}

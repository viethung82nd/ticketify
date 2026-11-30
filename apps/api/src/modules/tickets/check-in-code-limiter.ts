import { HttpStatus, Injectable } from '@nestjs/common';
import { TicketErrorCode } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AppConfig } from '../../config/app-config.service';

export const checkInCodeKey = (staffId: string): string => `rl:checkin:code-miss:${staffId}`;

/**
 * Limits hand-typed check-in codes that match no ticket, per staff member (ROADMAP 6.5).
 *
 * A typed code carries no signature, so in theory a staff account could guess codes. Only misses
 * count, so a busy door where every code is right is never slowed down, and QR scans (signed)
 * are not limited at all: a member of staff who hits the limit can still scan.
 *
 * The hit is taken **before** the lookup, so a burst of parallel guesses cannot slip past the
 * limit, and given back when the code turned out to belong to a ticket. The price: attempts still
 * in flight count too, so one account sending more typed codes **at the same moment** than the
 * limit gets 429 for the extra ones even if they are right. A person typing cannot do that.
 * Fails open with Redis.
 */
@Injectable()
export class CheckInCodeLimiter {
  constructor(
    private readonly rateLimit: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  /** Takes one attempt; throws `429 TOO_MANY_ATTEMPTS` when the misses already used it up. */
  async take(staffId: string): Promise<void> {
    const result = await this.rateLimit.hit(
      checkInCodeKey(staffId),
      this.config.get('CHECKIN_CODE_MISS_LIMIT_MAX'),
      this.config.get('CHECKIN_CODE_MISS_WINDOW_SECONDS'),
    );
    if (result.allowed) return;

    throw apiException(
      HttpStatus.TOO_MANY_REQUESTS,
      TicketErrorCode.TOO_MANY_ATTEMPTS,
      'Too many ticket codes that match no ticket; scan the QR code or try again later',
      { retryAfterSeconds: result.retryAfterSeconds },
    );
  }

  /** The attempt was not a miss: give it back. */
  giveBack(staffId: string): Promise<void> {
    return this.rateLimit.refund(checkInCodeKey(staffId));
  }
}

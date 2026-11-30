import { HttpStatus, Injectable } from '@nestjs/common';
import { AuthErrorCode } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AppConfig } from '../../config/app-config.service';

export const registerIpKey = (ip: string): string => `rl:register:ip:${ip}`;

/**
 * Sign-up throttling (ROADMAP 6.5): one fixed-window counter per client IP (`req.ip`, which
 * follows `TRUST_PROXY` behind a reverse proxy).
 *
 * Each sign-up costs an argon2 hash and creates a user, so without a limit one address could
 * pin the CPU or mass-create accounts. Every attempt that reaches the service is counted up
 * front, including `409 EMAIL_TAKEN`, which also slows down probing which emails are registered.
 * Like login it fails open when Redis is down.
 */
@Injectable()
export class RegisterRateLimiter {
  constructor(
    private readonly rateLimit: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  /** Counts one sign-up; throws `429 TOO_MANY_ATTEMPTS` once the IP's budget is spent. */
  async consume(ip: string): Promise<void> {
    const result = await this.rateLimit.hit(
      registerIpKey(ip),
      this.config.get('REGISTER_RATE_LIMIT_MAX'),
      this.config.get('REGISTER_RATE_LIMIT_WINDOW_SECONDS'),
    );
    if (result.allowed) return;

    throw apiException(
      HttpStatus.TOO_MANY_REQUESTS,
      AuthErrorCode.TOO_MANY_ATTEMPTS,
      'Too many sign-ups from this address, please try again later',
      { retryAfterSeconds: result.retryAfterSeconds },
    );
  }
}

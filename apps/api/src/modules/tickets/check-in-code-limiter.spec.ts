import { HttpException, HttpStatus } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { FakeRedis } from '../../common/rate-limit/testing/fake-redis';
import { testConfig } from '../../config/testing/test-config';
import { CheckInCodeLimiter, checkInCodeKey } from './check-in-code-limiter';

const STAFF = '01a17e75-7100-7679-b8b1-0000000000aa';

/** The 429 a call throws, or `null` when it was allowed. */
async function refusal(work: Promise<void>): Promise<HttpException | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (error instanceof HttpException) return error;
    throw error;
  }
}

describe('CheckInCodeLimiter', () => {
  let redis: FakeRedis;
  let limiter: CheckInCodeLimiter;

  beforeEach(() => {
    redis = new FakeRedis();
    limiter = new CheckInCodeLimiter(
      new RateLimitService(redis as unknown as Redis),
      testConfig({ CHECKIN_CODE_MISS_LIMIT_MAX: '2', CHECKIN_CODE_MISS_WINDOW_SECONDS: '900' }),
    );
  });

  it('allows MAX attempts that are kept, then 429 TOO_MANY_ATTEMPTS with retryAfterSeconds', async () => {
    for (let i = 0; i < 2; i++) expect(await refusal(limiter.take(STAFF))).toBeNull();
    redis.elapse(100);

    const error = await refusal(limiter.take(STAFF));

    expect(error?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error?.getResponse()).toEqual({
      code: 'TOO_MANY_ATTEMPTS',
      message: expect.any(String) as string,
      details: { retryAfterSeconds: 800 },
    });
  });

  it('an attempt given back does not count', async () => {
    for (let i = 0; i < 5; i++) {
      expect(await refusal(limiter.take(STAFF))).toBeNull();
      await limiter.giveBack(STAFF);
    }

    expect(redis.values.get(checkInCodeKey(STAFF))).toBe(0);
    expect(await refusal(limiter.take(STAFF))).toBeNull();
  });
});

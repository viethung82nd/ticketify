import { HttpException, HttpStatus } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { FakeRedis } from '../../common/rate-limit/testing/fake-redis';
import { testConfig } from '../../config/testing/test-config';
import { RegisterRateLimiter, registerIpKey } from './register-rate-limiter';

const IP = '203.0.113.7';
const OTHER_IP = '198.51.100.20';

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

describe('RegisterRateLimiter.consume', () => {
  let redis: FakeRedis;
  let limiter: RegisterRateLimiter;

  beforeEach(() => {
    redis = new FakeRedis();
    limiter = new RegisterRateLimiter(
      new RateLimitService(redis as unknown as Redis),
      testConfig({ REGISTER_RATE_LIMIT_MAX: '3', REGISTER_RATE_LIMIT_WINDOW_SECONDS: '3600' }),
    );
  });

  it('allows MAX sign-ups per IP and window, then 429 TOO_MANY_ATTEMPTS with retryAfterSeconds', async () => {
    for (let i = 0; i < 3; i++) expect(await refusal(limiter.consume(IP))).toBeNull();
    redis.elapse(600);

    const error = await refusal(limiter.consume(IP));

    expect(error?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error?.getResponse()).toEqual({
      code: 'TOO_MANY_ATTEMPTS',
      message: expect.any(String) as string,
      details: { retryAfterSeconds: 3000 },
    });
  });

  it('counts per IP and starts again once the window is over', async () => {
    for (let i = 0; i < 4; i++) await refusal(limiter.consume(IP));

    expect(await refusal(limiter.consume(OTHER_IP))).toBeNull();

    redis.elapse(3600);
    expect(await refusal(limiter.consume(IP))).toBeNull();
    expect(redis.values.get(registerIpKey(IP))).toBe(1);
  });

  it('fails open when Redis is down', async () => {
    redis.mode = 'error';

    for (let i = 0; i < 5; i++) expect(await refusal(limiter.consume(IP))).toBeNull();
  });
});

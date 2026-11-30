import { Logger } from '@nestjs/common';
import { RateLimitService } from '../../../src/common/rate-limit/rate-limit.service';
import { createTestRedis, type TestRedis } from '../../support/redis';

/** The counters on a real Redis: the MULTI of `hit` and the Lua script of `refund`. */
describe('RateLimitService (real Redis)', () => {
  let redis: TestRedis;
  let service: RateLimitService;

  beforeAll(async () => {
    redis = await createTestRedis();
    service = new RateLimitService(redis.client);
  });

  afterAll(async () => {
    await redis?.close();
  });

  beforeEach(async () => {
    await redis.client.flushdb();
  });

  it('hit counts up and blocks past the limit, with the window as TTL', async () => {
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await service.hit('rl:test', 2, 60));

    expect(results.map((r) => r.allowed)).toEqual([true, true, false]);
    expect(results[2]?.retryAfterSeconds).toBeGreaterThan(0);
    expect(results[2]?.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('refund takes one hit back and keeps the window TTL', async () => {
    await service.hit('rl:test', 2, 60);
    await service.hit('rl:test', 2, 60);

    await service.refund('rl:test');

    expect(await redis.client.get('rl:test')).toBe('1');
    expect(await redis.client.ttl('rl:test')).toBeGreaterThan(0);
  });

  it('refund on a window that is gone creates nothing', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');

    await service.refund('rl:test');

    expect(await redis.client.exists('rl:test')).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('20 parallel hit-then-refund pairs leave the counter at zero', async () => {
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        await service.hit('rl:test', 100, 60);
        await service.refund('rl:test');
      }),
    );

    expect(await redis.client.get('rl:test')).toBe('0');
  });
});

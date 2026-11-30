import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { FakeClock } from '../../infra/clock/testing/fake-clock';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import type { StorageService } from '../../infra/storage/storage.service';
import { type RankedMovie, TRENDING_CACHE_SECONDS, TrendingService } from './trending.service';

const RANKED: RankedMovie[] = [{ movieId: 'm1', ticketsSold: 3 }];

function setup(redis: Partial<Record<'get' | 'set', jest.Mock>>) {
  const queryRaw = jest.fn().mockResolvedValue(RANKED);
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  const service = new TrendingService(
    prisma,
    {} as StorageService,
    new FakeClock('2026-11-30T12:00:00Z'),
    redis as unknown as Redis,
  );
  return { service, queryRaw };
}

describe('TrendingService.ranking', () => {
  let warn: jest.SpyInstance<void, [message: unknown, ...rest: unknown[]]>;
  const warnings = () => warn.mock.calls.map(([message]) => String(message));
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('uses the cached ranking without touching Postgres', async () => {
    const { service, queryRaw } = setup({
      get: jest.fn().mockResolvedValue(JSON.stringify(RANKED)),
      set: jest.fn(),
    });
    await expect(service.ranking('week')).resolves.toEqual(RANKED);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('computes and caches the ranking on a miss, for TRENDING_CACHE_SECONDS', async () => {
    const set = jest.fn().mockResolvedValue('OK');
    const { service, queryRaw } = setup({ get: jest.fn().mockResolvedValue(null), set });
    await expect(service.ranking('day')).resolves.toEqual(RANKED);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(
      'trending:movies:v1:day',
      JSON.stringify(RANKED),
      'EX',
      TRENDING_CACHE_SECONDS,
    );
  });

  it('fails open when Redis errors: Postgres answers and a warning is logged', async () => {
    const { service, queryRaw } = setup({
      get: jest.fn().mockRejectedValue(new Error('Connection is closed.')),
      set: jest.fn().mockRejectedValue(new Error('Connection is closed.')),
    });
    await expect(service.ranking('week')).resolves.toEqual(RANKED);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(warnings()).toEqual([
      expect.stringMatching(/read skipped \(fail-open\).*Connection is closed/),
      expect.stringMatching(/write skipped.*Connection is closed/),
    ]);
  });

  it('fails open when Redis does not answer within the timeout', async () => {
    jest.useFakeTimers();
    try {
      const never = () => new Promise<never>(() => undefined);
      const { service } = setup({ get: jest.fn(never), set: jest.fn(never) });
      const result = service.ranking('week');
      await jest.advanceTimersByTimeAsync(1_000);
      await expect(result).resolves.toEqual(RANKED);
      expect(warnings()).toEqual([
        expect.stringMatching(/fail-open.*timeout/),
        expect.stringMatching(/write skipped.*timeout/),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });
});

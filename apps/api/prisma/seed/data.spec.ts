import { existsSync } from 'node:fs';
import { isBackdropKey, isPosterKey } from '@ticketify/shared';
import { buildRoomLayout, MOVIES, GENRES, ROOM, SEAT_PRICES } from './data';
import { loadSeedEnv, seedStorageOf } from './env';
import { seedImageFile, seedImageKey } from './images';

describe('seed data', () => {
  const layout = buildRoomLayout(ROOM.rows, ROOM.cols);

  it('builds a full 10×12 grid with unique positions', () => {
    expect(layout).toHaveLength(120);
    expect(new Set(layout.map((s) => `${s.row}-${s.number}`)).size).toBe(120);
    expect(new Set(layout.map((s) => s.row))).toEqual(new Set('ABCDEFGHIJ'.split('')));
  });

  it('contains all three seat types', () => {
    const counts = layout.reduce<Record<string, number>>((acc, s) => {
      acc[s.type] = (acc[s.type] ?? 0) + 1;
      return acc;
    }, {});

    expect(counts).toEqual({ STANDARD: 76, VIP: 32, COUPLE: 12 });
  });

  it('pairs couple seats: exactly two adjacent seats in the same row per group', () => {
    const couples = layout.filter((s) => s.type === 'COUPLE');
    const groups = new Map<number, typeof couples>();
    for (const seat of couples) {
      expect(seat.coupleGroup).not.toBeNull();
      const group = groups.get(seat.coupleGroup!) ?? [];
      group.push(seat);
      groups.set(seat.coupleGroup!, group);
    }

    expect(groups.size).toBe(6);
    for (const [, pair] of groups) {
      expect(pair).toHaveLength(2);
      expect(pair[0]!.row).toBe(pair[1]!.row);
      expect(Math.abs(pair[0]!.number - pair[1]!.number)).toBe(1);
    }
  });

  it('only couple seats have a coupleGroup', () => {
    for (const seat of layout.filter((s) => s.type !== 'COUPLE')) {
      expect(seat.coupleGroup).toBeNull();
    }
  });

  it('prices every seat type × day type', () => {
    for (const type of ['STANDARD', 'VIP', 'COUPLE'] as const) {
      for (const day of ['WEEKDAY', 'WEEKEND', 'HOLIDAY'] as const) {
        expect(Number.isInteger(SEAT_PRICES[type][day])).toBe(true);
        expect(SEAT_PRICES[type][day]).toBeGreaterThan(0);
      }
    }
  });

  it('only references known genres', () => {
    const known = new Set<string>(GENRES.map((g) => g.slug));
    for (const movie of MOVIES) {
      for (const slug of movie.genres) expect(known.has(slug)).toBe(true);
    }
  });

  it('has unique slugs and titles', () => {
    expect(new Set(MOVIES.map((m) => m.slug)).size).toBe(MOVIES.length);
    expect(new Set(MOVIES.map((m) => m.title)).size).toBe(MOVIES.length);
  });

  it('covers every status, so both home carousels and the admin list have movies', () => {
    const count = (status: string) => MOVIES.filter((m) => m.status === status).length;
    expect(count('NOW_SHOWING')).toBeGreaterThanOrEqual(6);
    expect(count('COMING_SOON')).toBeGreaterThanOrEqual(6);
    expect(count('ENDED')).toBeGreaterThanOrEqual(1);
  });
});

describe('seed images', () => {
  it.each(MOVIES.map((m) => m.slug))('%s has a drawn poster and backdrop', (slug) => {
    expect(existsSync(seedImageFile('poster', slug))).toBe(true);
    expect(existsSync(seedImageFile('backdrop', slug))).toBe(true);
  });

  it('keys have the server shape of their kind and are the same on every run', () => {
    const poster = seedImageKey('poster', 'mua-ha-cuoi-cung');
    const backdrop = seedImageKey('backdrop', 'mua-ha-cuoi-cung');

    expect(isPosterKey(poster)).toBe(true);
    expect(isBackdropKey(backdrop)).toBe(true);
    expect(seedImageKey('poster', 'mua-ha-cuoi-cung')).toBe(poster);
    expect(seedImageKey('poster', 'biet-doi-sao-bang')).not.toBe(poster);
  });

  it('uploads only with every S3 setting present', () => {
    const base = {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      SEED_ADMIN_PASSWORD: 'password-1',
      SEED_STAFF_PASSWORD: 'password-2',
      SEED_USER_PASSWORD: 'password-3',
    };
    const s3 = {
      S3_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
      S3_BUCKET: 'ticketify',
    };

    expect(seedStorageOf(loadSeedEnv(base))).toBeNull();
    expect(seedStorageOf(loadSeedEnv({ ...base, ...s3, S3_BUCKET: '' }))).toBeNull();
    expect(seedStorageOf(loadSeedEnv({ ...base, ...s3 }))).toEqual({
      endpoint: 'http://localhost:9000',
      region: 'us-east-1',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      bucket: 'ticketify',
      forcePathStyle: true,
    });
  });
});

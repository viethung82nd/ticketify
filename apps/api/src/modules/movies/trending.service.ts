import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  MovieStatus,
  TRENDING_LIMITS,
  type TrendingMovies,
  type TrendingWindow,
} from '@ticketify/shared';
import { Redis } from 'ioredis';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { StorageService } from '../../infra/storage/storage.service';
import {
  MOVIE_INCLUDE,
  MOVIE_ORDER,
  movieImageUrls,
  type MovieWithGenres,
  toMovieView,
} from './movie-view';

/** One row of the ranking: what is cached, before the movies are loaded. */
export interface RankedMovie {
  movieId: string;
  ticketsSold: number;
}

/** How long a window's ranking is reused. Short: a sale shows up within a minute. */
export const TRENDING_CACHE_SECONDS = 60;

/** Upper bound on one Redis round trip, so a hung Redis cannot stall the home page. */
const REDIS_TIMEOUT_MS = 500;

export const trendingCacheKey = (window: TrendingWindow) => `trending:movies:v1:${window}`;

const HOUR_MS = 60 * 60 * 1_000;

/**
 * Movies ranked by tickets sold (`GET /movies/trending`).
 *
 * A ticket counts when its booking is CONFIRMED with `confirmed_at` inside the rolling window
 * and the ticket is not VOID; checked-in tickets still count. ENDED movies are left out. When
 * fewer movies sold anything than asked for, the newest releases fill the list with 0 tickets,
 * so the home page never shows an empty ranking.
 *
 * The ranking (ids and counts, top `limitMax`) is cached per window for
 * `TRENDING_CACHE_SECONDS`; the movies and their poster URLs are loaded fresh on every call.
 * **Fail-open**: if Redis is down or slow the ranking is computed from Postgres instead.
 */
@Injectable()
export class TrendingService {
  private readonly logger = new Logger(TrendingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async trending(window: TrendingWindow, limit: number): Promise<TrendingMovies> {
    const ranked = (await this.ranking(window)).slice(0, limit);
    const movies = await this.loadMovies(ranked.map((row) => row.movieId));

    // A movie that ended since the ranking was cached drops out here.
    const items: { ticketsSold: number; movie: MovieWithGenres }[] = [];
    for (const row of ranked) {
      const movie = movies.get(row.movieId);
      if (movie) items.push({ ticketsSold: row.ticketsSold, movie });
    }
    if (items.length < limit) {
      const fill = await this.newestExcept(
        items.map((item) => item.movie.id),
        limit - items.length,
      );
      items.push(...fill.map((movie) => ({ ticketsSold: 0, movie })));
    }

    return {
      window,
      items: await Promise.all(
        items.map(async (item, index) => ({
          rank: index + 1,
          ticketsSold: item.ticketsSold,
          movie: toMovieView(item.movie, await movieImageUrls(this.storage, item.movie)),
        })),
      ),
    };
  }

  /** Top `limitMax` movies with at least one ticket sold in the window, from cache or SQL. */
  async ranking(window: TrendingWindow): Promise<RankedMovie[]> {
    const key = trendingCacheKey(window);
    const cached = await this.readCache(key);
    if (cached) return cached;

    const ranked = await this.rankFromDatabase(window);
    await this.writeCache(key, ranked);
    return ranked;
  }

  /**
   * Ties go to the newer release, then the title, so the order is stable between calls.
   * Grouping by the movie's primary key lets the ORDER BY use its other columns.
   */
  private rankFromDatabase(window: TrendingWindow): Promise<RankedMovie[]> {
    const since = new Date(
      this.clock.now().getTime() - TRENDING_LIMITS.windowHours[window] * HOUR_MS,
    );
    return this.prisma.$queryRaw<RankedMovie[]>`
      SELECT m.id AS "movieId", COUNT(*)::int AS "ticketsSold"
      FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      JOIN showtimes s ON s.id = t.showtime_id
      JOIN movies m ON m.id = s.movie_id
      WHERE b.status = 'CONFIRMED'
        AND b.confirmed_at >= ${since}
        AND t.status <> 'VOID'
        AND m.status <> 'ENDED'
      GROUP BY m.id
      ORDER BY "ticketsSold" DESC, m.release_date DESC, m.title ASC, m.id ASC
      LIMIT ${TRENDING_LIMITS.limitMax}
    `;
  }

  private async loadMovies(ids: string[]): Promise<Map<string, MovieWithGenres>> {
    if (ids.length === 0) return new Map();
    const movies = await this.prisma.movie.findMany({
      where: { id: { in: ids }, status: { not: MovieStatus.ENDED } },
      include: MOVIE_INCLUDE,
    });
    return new Map(movies.map((movie) => [movie.id, movie]));
  }

  /** Newest releases that are not ENDED and not already ranked, same order as `/movies`. */
  private newestExcept(ids: string[], take: number): Promise<MovieWithGenres[]> {
    return this.prisma.movie.findMany({
      where: { id: { notIn: ids }, status: { not: MovieStatus.ENDED } },
      include: MOVIE_INCLUDE,
      orderBy: MOVIE_ORDER,
      take,
    });
  }

  private async readCache(key: string): Promise<RankedMovie[] | null> {
    try {
      const raw = await withTimeout(this.redis.get(key));
      return raw === null ? null : (JSON.parse(raw) as RankedMovie[]);
    } catch (error) {
      this.logger.warn(`Trending cache read skipped (fail-open) for ${key}: ${messageOf(error)}`);
      return null;
    }
  }

  private async writeCache(key: string, ranked: RankedMovie[]): Promise<void> {
    try {
      await withTimeout(this.redis.set(key, JSON.stringify(ranked), 'EX', TRENDING_CACHE_SECONDS));
    } catch (error) {
      this.logger.warn(`Trending cache write skipped for ${key}: ${messageOf(error)}`);
    }
  }
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Redis timeout after ${REDIS_TIMEOUT_MS}ms`)),
      REDIS_TIMEOUT_MS,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

import { HttpStatus, Injectable } from '@nestjs/common';
import {
  addDays,
  type AdminMovie,
  CATALOG_LIMITS,
  cinemaInstantOf,
  CatalogErrorCode,
  MovieStatus,
  type Movie as MovieView,
  onSaleOnlineAfter,
  type Page,
  type SchedulableMovie,
  ShowtimeStatus,
} from '@ticketify/shared';
import { formatIsoDate, parseIsoDate } from '../../common/calendar-date';
import { apiException } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import type { Prisma } from '../../generated/prisma/client';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { shownCinema } from '../cinemas/shown-cinema';
import { StorageService } from '../../infra/storage/storage.service';
import type { ListMoviesQueryDto } from './dto/list-movies-query.dto';
import type { CreateMovieDto, UpdateMovieDto } from './dto/movie.dto';
import {
  MOVIE_INCLUDE,
  MOVIE_ORDER,
  type MovieWithGenres,
  movieImageUrls,
  toAdminMovieView,
  toMovieView,
} from './movie-view';
import { pageOf, resolvePaging } from './paging';
import {
  firstFreeSlug,
  RESERVED_SLUGS,
  SEARCH_FOLD_FROM,
  SEARCH_FOLD_TO,
  searchPattern,
  slugify,
} from './slug';

type Tx = Prisma.TransactionClient;

interface MovieImageKeys {
  posterKey: string | null;
  backdropKey: string | null;
}

/** What `update` needs of the stored movie, read under its row lock. */
interface LockedMovie extends MovieImageKeys {
  status: MovieStatus;
  releaseDate: string;
  endDate: string | null;
}

/** Slug for titles with no Latin letters or digits at all. */
const FALLBACK_SLUG = 'phim';

/**
 * Two creates with the same title are serialized by an advisory lock, so the retry is only for
 * races with an explicit slug set by `update` at the same moment.
 */
const SLUG_ATTEMPTS = 5;

const invalidDateRange = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    CatalogErrorCode.INVALID_DATE_RANGE,
    'endDate must not be before releaseDate',
    { field: 'endDate' },
  );

const hasOpenShowtimes = (openShowtimeCount: number, firstStartsAt: Date) =>
  apiException(
    HttpStatus.CONFLICT,
    CatalogErrorCode.MOVIE_HAS_OPEN_SHOWTIMES,
    'Showtimes after this end are still on sale; send force: true to save anyway',
    { openShowtimeCount, firstStartsAt: firstStartsAt.toISOString() },
  );

const movieNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, CatalogErrorCode.MOVIE_NOT_FOUND, 'Movie not found');

const invalidGenres = (genreIds: string[]) =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    CatalogErrorCode.INVALID_GENRES,
    'Some genres do not exist',
    { field: 'genreIds', genreIds },
  );

const hasShowtimes = () =>
  apiException(
    HttpStatus.CONFLICT,
    CatalogErrorCode.MOVIE_HAS_SHOWTIMES,
    'Movie has showtimes and cannot be deleted; set its status to ENDED instead',
  );

const slugTaken = (slug: string) =>
  apiException(HttpStatus.CONFLICT, CatalogErrorCode.SLUG_TAKEN, 'Slug is already in use', {
    field: 'slug',
    slug,
  });

export interface ListOptions {
  defaultPageSize: number;
  /** Admin lists every status; the public list hides ENDED unless asked for it. */
  includeEnded: boolean;
}

@Injectable()
export class MoviesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfig,
    private readonly clock: ClockService,
  ) {}

  // ─── Reads ───

  /** Movies a manager may schedule now: open and not ENDED, by title (the showtime forms). */
  async listSchedulable(): Promise<SchedulableMovie[]> {
    const movies = await this.prisma.movie.findMany({
      where: { scheduleOpen: true, status: { not: MovieStatus.ENDED } },
      select: {
        id: true,
        title: true,
        duration: true,
        status: true,
        releaseDate: true,
        endDate: true,
      },
    });
    return movies
      .map((movie) => ({
        ...movie,
        releaseDate: formatIsoDate(movie.releaseDate),
        endDate: movie.endDate ? formatIsoDate(movie.endDate) : null,
      }))
      .sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  }

  /**
   * ADMIN only: open or lock a movie for new showtimes, audited. Locking never touches existing
   * showtimes, tickets or what customers see; setting the state it already has changes nothing.
   */
  async setScheduleOpen(actorId: string, id: string, open: boolean): Promise<AdminMovie> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const [movie] = await tx.$queryRaw<{ schedule_open: boolean }[]>`
        SELECT schedule_open FROM movies WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      if (!movie) throw movieNotFound();
      if (movie.schedule_open === open) return;
      await tx.movie.update({ where: { id }, data: { scheduleOpen: open } });
      await writeAuditLog(
        tx,
        {
          action: open ? AuditAction.MOVIE_SCHEDULE_OPENED : AuditAction.MOVIE_SCHEDULE_LOCKED,
          entityType: AuditEntity.MOVIE,
          entityId: id,
          actorId,
          note: open ? 'movie opened for scheduling' : 'movie locked for scheduling',
          before: { scheduleOpen: movie.schedule_open },
          after: { scheduleOpen: open },
        },
        now,
      );
    });
    return this.getById(id);
  }

  listPublic(query: ListMoviesQueryDto): Promise<Page<MovieView>> {
    return this.list(query, {
      defaultPageSize: CATALOG_LIMITS.publicPageSizeDefault,
      includeEnded: false,
    }).then(async (page) => ({
      ...page,
      items: await Promise.all(page.items.map((movie) => this.toView(movie))),
    }));
  }

  listAdmin(query: ListMoviesQueryDto): Promise<Page<AdminMovie>> {
    return this.list(query, {
      defaultPageSize: CATALOG_LIMITS.adminPageSizeDefault,
      includeEnded: true,
    }).then(async (page) => ({
      ...page,
      items: await Promise.all(page.items.map((movie) => this.toAdminView(movie))),
    }));
  }

  async getBySlug(slug: string): Promise<MovieView> {
    const movie = await this.prisma.movie.findUnique({ where: { slug }, include: MOVIE_INCLUDE });
    if (!movie) throw movieNotFound();
    return this.toView(movie);
  }

  async getById(id: string): Promise<AdminMovie> {
    const movie = await this.prisma.movie.findUnique({ where: { id }, include: MOVIE_INCLUDE });
    if (!movie) throw movieNotFound();
    return this.toAdminView(movie);
  }

  private async list(
    query: ListMoviesQueryDto,
    options: ListOptions,
  ): Promise<Page<MovieWithGenres>> {
    const paging = resolvePaging(query, options.defaultPageSize);
    const where: Prisma.MovieWhereInput = {};

    if (query.status) where.status = query.status;
    else if (!options.includeEnded) where.status = { not: MovieStatus.ENDED };
    if (query.ageRating) where.ageRating = query.ageRating;
    if (query.genre) where.genres = { some: { genre: { slug: query.genre } } };
    if (query.cinemaId) {
      where.showtimes = {
        some: {
          status: ShowtimeStatus.SCHEDULED,
          startsAt: { gt: onSaleOnlineAfter(this.clock.now()) },
          room: { cinemaId: query.cinemaId, cinema: shownCinema(this.config.get('DEMO_MODE')) },
        },
      };
    }
    if (query.q) where.id = { in: await this.searchIds(query.q) };
    // The lock is admin data: the public list ignores the filter.
    if (options.includeEnded && query.scheduleOpen !== undefined) {
      where.scheduleOpen = query.scheduleOpen;
    }

    const [total, movies] = await this.prisma.$transaction([
      this.prisma.movie.count({ where }),
      this.prisma.movie.findMany({
        where,
        include: MOVIE_INCLUDE,
        orderBy: MOVIE_ORDER,
        skip: paging.skip,
        take: paging.pageSize,
      }),
    ]);
    return pageOf(movies, total, paging);
  }

  /**
   * Ids of movies whose title, original title or slug contains `q`, ignoring case and Vietnamese
   * diacritics. A sequential scan: fine for one cinema's catalog (hundreds of rows), see README.
   */
  private async searchIds(q: string): Promise<string[]> {
    const pattern = searchPattern(q);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM movies
      WHERE lower(translate(title, ${SEARCH_FOLD_FROM}, ${SEARCH_FOLD_TO})) LIKE ${pattern} ESCAPE '\\'
         OR lower(translate(original_title, ${SEARCH_FOLD_FROM}, ${SEARCH_FOLD_TO})) LIKE ${pattern} ESCAPE '\\'
         OR slug LIKE ${pattern} ESCAPE '\\'`;
    return rows.map((row) => row.id);
  }

  // ─── Writes ───

  async create(dto: CreateMovieDto): Promise<AdminMovie> {
    await this.verifyImages(dto);
    if (dto.endDate && dto.endDate < dto.releaseDate) throw invalidDateRange();
    const base = slugify(dto.title) || FALLBACK_SLUG;

    for (let attempt = 1; ; attempt++) {
      try {
        const movie = await this.prisma.$transaction(async (tx) => {
          await this.assertGenresExist(tx, dto.genreIds);
          const slug = await this.freeSlug(tx, base);
          return tx.movie.create({
            data: {
              title: dto.title,
              originalTitle: dto.originalTitle ?? null,
              slug,
              synopsis: dto.synopsis ?? null,
              duration: dto.duration,
              ageRating: dto.ageRating,
              status: dto.status,
              releaseDate: parseIsoDate(dto.releaseDate),
              posterKey: dto.posterKey ?? null,
              backdropKey: dto.backdropKey ?? null,
              director: dto.director ?? null,
              cast: dto.cast ?? [],
              language: dto.language ?? null,
              subtitle: dto.subtitle ?? null,
              trailerUrl: dto.trailerUrl ?? null,
              ticketSurcharge: dto.ticketSurcharge ?? 0,
              endDate: dto.endDate ? parseIsoDate(dto.endDate) : null,
              genres: { create: dto.genreIds.map((genreId) => ({ genreId })) },
            },
            include: MOVIE_INCLUDE,
          });
        });
        return await this.toAdminView(movie);
      } catch (error) {
        // The whole transaction rolled back; try again with a fresh view of taken slugs.
        if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
          if (attempt < SLUG_ATTEMPTS) continue;
          throw slugTaken(base);
        }
        // A genre deleted between the check and the insert.
        if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) {
          throw invalidGenres(dto.genreIds);
        }
        throw error;
      }
    }
  }

  async update(id: string, dto: UpdateMovieDto): Promise<AdminMovie> {
    await this.verifyImages(dto);

    let result: { movie: MovieWithGenres; previous: MovieImageKeys };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        // Row lock: concurrent image changes see each other's keys, so the right ones are removed.
        const previous = await this.lockMovie(tx, id);
        await this.assertEndAllowed(tx, id, previous, dto);
        if (dto.genreIds) await this.assertGenresExist(tx, dto.genreIds);
        if (dto.slug !== undefined) await this.assertSlugFree(tx, dto.slug, id);

        const movie = await tx.movie.update({
          where: { id },
          data: {
            title: dto.title,
            originalTitle: dto.originalTitle,
            slug: dto.slug,
            synopsis: dto.synopsis,
            duration: dto.duration,
            ageRating: dto.ageRating,
            status: dto.status,
            releaseDate: dto.releaseDate === undefined ? undefined : parseIsoDate(dto.releaseDate),
            posterKey: dto.posterKey,
            backdropKey: dto.backdropKey,
            director: dto.director,
            cast: dto.cast,
            language: dto.language,
            subtitle: dto.subtitle,
            trailerUrl: dto.trailerUrl,
            ticketSurcharge: dto.ticketSurcharge,
            endDate:
              dto.endDate === undefined
                ? undefined
                : dto.endDate === null
                  ? null
                  : parseIsoDate(dto.endDate),
            genres:
              dto.genreIds === undefined
                ? undefined
                : {
                    deleteMany: {},
                    create: dto.genreIds.map((genreId) => ({ genreId })),
                  },
          },
          include: MOVIE_INCLUDE,
        });
        return { movie, previous };
      });
    } catch (error) {
      if (dto.slug !== undefined && isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
        throw slugTaken(dto.slug);
      }
      if (dto.genreIds && isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) {
        throw invalidGenres(dto.genreIds);
      }
      throw error;
    }

    const { movie, previous } = result;
    for (const key of [previous.posterKey, previous.backdropKey]) {
      if (key && key !== movie.posterKey && key !== movie.backdropKey) {
        await this.removeImageIfUnused(key);
      }
    }
    return this.toAdminView(movie);
  }

  /** Only movies without any showtime; otherwise the admin should set status ENDED. */
  async remove(id: string): Promise<void> {
    let images: MovieImageKeys;
    try {
      images = await this.prisma.$transaction(async (tx) => {
        // FOR UPDATE blocks a concurrent showtime insert (its FK check needs a share lock).
        const keys = await this.lockMovie(tx, id);
        if ((await tx.showtime.count({ where: { movieId: id } })) > 0) throw hasShowtimes();
        await tx.movie.delete({ where: { id } });
        return keys;
      });
    } catch (error) {
      // showtimes.movie_id is ON DELETE RESTRICT: the database is the last line of defence.
      if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) throw hasShowtimes();
      throw error;
    }
    for (const key of [images.posterKey, images.backdropKey]) {
      if (key) await this.removeImageIfUnused(key);
    }
  }

  // ─── Helpers ───

  /** 422 unless every image key sent was uploaded (`null` removes an image: nothing to check). */
  private async verifyImages(dto: {
    posterKey?: string | null;
    backdropKey?: string | null;
  }): Promise<void> {
    if (dto.posterKey) await this.storage.verifyImage('poster', dto.posterKey);
    if (dto.backdropKey) await this.storage.verifyImage('backdrop', dto.backdropKey);
  }

  /**
   * Locks the movie row for the rest of the transaction; returns its image keys and what the end
   * checks need. A showtime insert takes FOR SHARE on the movie (ROADMAP "Đã chốt"), so no new
   * showtime can appear between the open-showtime count and the commit.
   */
  private async lockMovie(tx: Tx, id: string): Promise<LockedMovie> {
    const rows = await tx.$queryRaw<
      {
        poster_key: string | null;
        backdrop_key: string | null;
        status: MovieStatus;
        release_date: Date;
        end_date: Date | null;
      }[]
    >`
      SELECT poster_key, backdrop_key, status::text AS status, release_date, end_date
      FROM movies WHERE id = ${id}::uuid FOR UPDATE`;
    const row = rows[0];
    if (!row) throw movieNotFound();
    return {
      posterKey: row.poster_key,
      backdropKey: row.backdrop_key,
      status: row.status,
      releaseDate: formatIsoDate(row.release_date),
      endDate: row.end_date ? formatIsoDate(row.end_date) : null,
    };
  }

  /**
   * UC-A03: the merged dates must stay in order (422), and an update that ends the movie while
   * showtimes after that end are still on sale needs `force` (409). "Ends" = status becomes
   * ENDED (cut-off: now), or the end date is set or moved earlier (cut-off: the start of the
   * following cinema day). Nothing is cancelled either way: the admin decides about those
   * showtimes.
   */
  private async assertEndAllowed(
    tx: Tx,
    id: string,
    previous: LockedMovie,
    dto: UpdateMovieDto,
  ): Promise<void> {
    const releaseDate = dto.releaseDate ?? previous.releaseDate;
    const endDate = dto.endDate === undefined ? previous.endDate : dto.endDate;
    if (endDate && endDate < releaseDate) throw invalidDateRange();
    if (dto.force) return;

    const now = this.clock.now();
    const cutoffs: Date[] = [];
    if (dto.status === MovieStatus.ENDED && previous.status !== MovieStatus.ENDED) {
      cutoffs.push(now);
    }
    if (dto.endDate && (previous.endDate === null || dto.endDate < previous.endDate)) {
      const nextDay = addDays(dto.endDate, 1);
      cutoffs.push(cinemaInstantOf(nextDay, '00:00', this.config.get('CINEMA_TZ')));
    }
    if (cutoffs.length === 0) return;

    const from = new Date(Math.max(now.getTime(), Math.min(...cutoffs.map((d) => d.getTime()))));
    const open = await tx.showtime.aggregate({
      where: { movieId: id, status: 'SCHEDULED', startsAt: { gte: from } },
      _count: { _all: true },
      _min: { startsAt: true },
    });
    if (open._count._all > 0 && open._min.startsAt) {
      throw hasOpenShowtimes(open._count._all, open._min.startsAt);
    }
  }

  private async assertGenresExist(tx: Tx, genreIds: string[]): Promise<void> {
    if (genreIds.length === 0) return;
    const found = await tx.genre.findMany({
      where: { id: { in: genreIds } },
      select: { id: true },
    });
    const existing = new Set(found.map((genre) => genre.id));
    const missing = genreIds.filter((id) => !existing.has(id));
    if (missing.length > 0) throw invalidGenres(missing);
  }

  /**
   * `base`, or the first free `base-N`. Callers creating the same base wait for each other on
   * a transaction-scoped advisory lock, so they never pick the same slug; the unique index
   * stays the final arbiter.
   */
  private async freeSlug(tx: Tx, base: string): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`movie-slug:${base}`}))`;
    const rows = await tx.movie.findMany({
      where: { OR: [{ slug: base }, { slug: { startsWith: `${base}-` } }] },
      select: { slug: true },
    });
    return firstFreeSlug(base, new Set(rows.map((row) => row.slug)));
  }

  private async assertSlugFree(tx: Tx, slug: string, movieId: string): Promise<void> {
    if (RESERVED_SLUGS.has(slug)) throw slugTaken(slug);
    const owner = await tx.movie.findUnique({ where: { slug }, select: { id: true } });
    if (owner && owner.id !== movieId) throw slugTaken(slug);
  }

  /** Deletes a replaced image unless a movie still points at the same object. */
  private async removeImageIfUnused(key: string): Promise<void> {
    const users = await this.prisma.movie.count({
      where: { OR: [{ posterKey: key }, { backdropKey: key }] },
    });
    if (users > 0) return;
    await this.storage.deleteQuietly(key);
  }

  private async toView(movie: MovieWithGenres): Promise<MovieView> {
    return toMovieView(movie, await movieImageUrls(this.storage, movie));
  }

  private async toAdminView(movie: MovieWithGenres): Promise<AdminMovie> {
    return toAdminMovieView(movie, await movieImageUrls(this.storage, movie));
  }
}

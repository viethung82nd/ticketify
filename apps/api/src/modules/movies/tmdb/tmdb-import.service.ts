import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  addDays,
  type AgeRating,
  imageContentTypeOfKey,
  MOVIE_IMAGES,
  type MovieImageKind,
  MovieStatus,
  type TmdbImportAction,
  type TmdbImportReport,
} from '@ticketify/shared';
import { formatIsoDate, parseIsoDate } from '../../../common/calendar-date';
import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import type { ObjectStorage } from '../../../infra/storage/object-storage';
import { RESERVED_SLUGS } from '../slug';
import { type TmdbClient, TmdbError } from './tmdb-client';
import {
  DEFAULT_RUN_DAYS,
  importSlug,
  type MappedGenre,
  type MappedMovie,
  mapTmdbMovie,
} from './tmdb-mapper';

export interface ImportOptions {
  dryRun?: boolean;
  /** How many now-playing movies to import (TMDB pages hold 20). */
  limit?: number;
  page?: number;
}

type Row = TmdbImportReport['movies'][number];

const IMAGE_SIZE = { poster: 'w500', backdrop: 'w1280' } as const;
const COLUMN = { poster: 'posterKey', backdrop: 'backdropKey' } as const;
const EXTENSIONS = new Set(['jpg', 'png', 'webp']);

/**
 * `posters/{uuid}.jpg` (or `backdrops/`), the shape the upload endpoint generates, with the uuid
 * derived from the TMDB image path: a re-run maps the same image to the same object.
 */
export function tmdbImageKey(kind: MovieImageKind, path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (!EXTENSIONS.has(ext)) return null;
  const hex = createHash('sha256').update(`tmdb:${kind}:${path}`).digest('hex');
  const uuid = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
  return `${MOVIE_IMAGES[kind].prefix}${uuid}.${ext}`;
}

/**
 * Imports TMDB "now playing" movies into the catalog (movies, genres, poster and backdrop).
 * Catalog only: showtimes, rooms and prices stay with the admin.
 *
 * - Upserts by `tmdbId`, so running it twice creates nothing new.
 * - A new movie gets every field. An existing one only refreshes TMDB facts (running time,
 *   original title, director, cast, a real Vietnamese rating) and fills fields that are empty;
 *   title, synopsis, release and end dates, genres and images an admin set are kept.
 * - Images go to object storage through the same `ObjectStorage` port as the rest of the API.
 * - `dryRun` reads TMDB and the database and writes nothing anywhere.
 */
export class TmdbImportService {
  private readonly logger = new Logger(TmdbImportService.name);

  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage,
    private readonly tmdb: TmdbClient,
    /** Today on the cinema's calendar, `YYYY-MM-DD`. */
    private readonly today: () => string,
  ) {}

  get configured(): boolean {
    return this.tmdb.configured;
  }

  async importNowPlaying(options: ImportOptions = {}): Promise<TmdbImportReport> {
    const list = await this.tmdb.nowPlaying(options.page ?? 1);
    const ids = list.results.slice(0, options.limit ?? list.results.length).map((m) => m.id);
    return this.importIds(ids, options.dryRun ?? false);
  }

  importOne(tmdbId: number, options: { dryRun?: boolean } = {}): Promise<TmdbImportReport> {
    return this.importIds([tmdbId], options.dryRun ?? false);
  }

  private async importIds(ids: number[], dryRun: boolean): Promise<TmdbImportReport> {
    const report: TmdbImportReport = {
      dryRun,
      created: 0,
      updated: 0,
      skipped: 0,
      failed: [],
      movies: [],
    };
    const genreNames = await this.tmdb.genres();
    for (const tmdbId of ids) {
      try {
        const row = await this.importMovie(tmdbId, genreNames, dryRun);
        report[row.action]++;
        report.movies.push(row);
      } catch (error) {
        // A refused token or a TMDB outage fails the whole run, not one movie after another.
        if (error instanceof TmdbError && error.kind !== 'not_found') throw error;
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`TMDB ${tmdbId}: ${reason}`);
        report.failed.push({ tmdbId, reason });
      }
    }
    return report;
  }

  private async importMovie(
    tmdbId: number,
    genreNames: ReadonlyMap<number, string>,
    dryRun: boolean,
  ): Promise<Row> {
    const details = await this.tmdb.movie(tmdbId);
    const mapped = mapTmdbMovie(details, genreNames, this.today());
    if (!mapped.ok) {
      this.logger.warn(`TMDB ${tmdbId} skipped: ${mapped.reason}`);
      return row(tmdbId, '', details.title, 'skipped', false, [mapped.reason]);
    }
    const movie = mapped.movie;
    const existing = await this.prisma.movie.findUnique({
      where: { tmdbId },
      include: { genres: { select: { genreId: true } } },
    });
    return existing ? this.update(existing, movie, dryRun) : this.create(movie, dryRun);
  }

  // ─── Create ───

  private async create(movie: MappedMovie, dryRun: boolean): Promise<Row> {
    const taken = new Set(
      (
        await this.prisma.movie.findMany({
          where: { slug: { startsWith: importSlug(movie.title, movie.tmdbId, () => false) } },
          select: { slug: true },
        })
      ).map((m) => m.slug),
    );
    const slug = importSlug(
      movie.title,
      movie.tmdbId,
      (candidate) => taken.has(candidate) || RESERVED_SLUGS.has(candidate),
    );
    const notes: string[] = [];
    if (dryRun) {
      for (const kind of ['poster', 'backdrop'] as const) {
        if (!pathOf(movie, kind)) notes.push(`no ${kind} on TMDB`);
      }
      return row(movie.tmdbId, slug, movie.title, 'created', movie.needsReview, notes);
    }

    const keys = {
      poster: await this.uploadImage('poster', pathOf(movie, 'poster'), notes),
      backdrop: await this.uploadImage('backdrop', pathOf(movie, 'backdrop'), notes),
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        const genreIds = await this.genreIds(tx, movie.genres);
        await tx.movie.create({
          data: {
            tmdbId: movie.tmdbId,
            slug,
            title: movie.title,
            originalTitle: movie.originalTitle,
            synopsis: movie.synopsis,
            duration: movie.duration,
            ageRating: movie.ageRating,
            status: movie.status,
            releaseDate: parseIsoDate(movie.releaseDate),
            endDate: parseIsoDate(movie.endDate),
            director: movie.director,
            cast: movie.cast,
            language: movie.language,
            subtitle: movie.subtitle,
            posterKey: keys.poster,
            backdropKey: keys.backdrop,
            genres: { create: genreIds.map((genreId) => ({ genreId })) },
          },
        });
      });
    } catch (error) {
      // Nothing refers to the new objects: remove them (the keys are this movie's own).
      for (const key of [keys.poster, keys.backdrop]) if (key) await this.deleteQuietly(key);
      throw error;
    }
    return row(movie.tmdbId, slug, movie.title, 'created', movie.needsReview, notes);
  }

  // ─── Update ───

  private async update(
    existing: Prisma.MovieGetPayload<{ include: { genres: { select: { genreId: true } } } }>,
    movie: MappedMovie,
    dryRun: boolean,
  ): Promise<Row> {
    const notes: string[] = [];
    const data: Prisma.MovieUncheckedUpdateManyInput = {};
    const set = <K extends keyof Prisma.MovieUncheckedUpdateManyInput>(
      key: K,
      value: Prisma.MovieUncheckedUpdateManyInput[K],
    ) => {
      data[key] = value;
    };

    // TMDB facts: refreshed when they changed.
    if (existing.duration !== movie.duration) set('duration', movie.duration);
    if (existing.originalTitle !== movie.originalTitle) set('originalTitle', movie.originalTitle);
    if (movie.director && existing.director !== movie.director) set('director', movie.director);
    if (movie.cast.length > 0 && existing.cast.join('|') !== movie.cast.join('|')) {
      set('cast', movie.cast);
    }
    if (!movie.needsReview && existing.ageRating !== movie.ageRating) {
      set('ageRating', movie.ageRating satisfies AgeRating);
    }
    // A coming movie whose day came; ENDED (an admin decision) is never touched.
    if (existing.status === MovieStatus.COMING_SOON && movie.status === MovieStatus.NOW_SHOWING) {
      set('status', MovieStatus.NOW_SHOWING);
    }

    // Admin-owned fields: filled when empty, otherwise kept (and said so when TMDB differs).
    if (existing.title !== movie.title) notes.push('title kept (differs from TMDB)');
    if (!existing.synopsis && movie.synopsis) set('synopsis', movie.synopsis);
    else if (movie.synopsis && existing.synopsis !== movie.synopsis) notes.push('synopsis kept');
    const releaseDate = formatIsoDate(existing.releaseDate);
    if (releaseDate !== movie.releaseDate) notes.push('release date kept');
    if (!existing.endDate) {
      const today = this.today();
      set(
        'endDate',
        parseIsoDate(addDays(releaseDate > today ? releaseDate : today, DEFAULT_RUN_DAYS)),
      );
    }
    if (!existing.language && movie.language) set('language', movie.language);
    if (!existing.subtitle && movie.subtitle) set('subtitle', movie.subtitle);

    const images: Partial<Record<MovieImageKind, string>> = {};
    for (const kind of ['poster', 'backdrop'] as const) {
      const current = existing[COLUMN[kind]];
      const path = pathOf(movie, kind);
      if (!path) continue;
      if (!current) {
        if (dryRun) set(COLUMN[kind], '(new)');
        else {
          const key = await this.uploadImage(kind, path, notes);
          if (key) {
            set(COLUMN[kind], key);
            images[kind] = key;
          }
        }
      } else if (current !== tmdbImageKey(kind, path)) {
        notes.push(`${kind} kept (set by an admin or an older TMDB image)`);
      }
    }
    const fillGenres = existing.genres.length === 0 && movie.genres.length > 0;

    if (Object.keys(data).length === 0 && !fillGenres) {
      return row(movie.tmdbId, existing.slug, existing.title, 'skipped', movie.needsReview, [
        'no changes',
        ...notes,
      ]);
    }
    if (dryRun) {
      const fields = [...Object.keys(data), ...(fillGenres ? ['genres'] : [])];
      notes.unshift(`would change: ${fields.join(', ')}`);
      return row(movie.tmdbId, existing.slug, existing.title, 'updated', movie.needsReview, notes);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Only fill an image column that is still empty: an admin who set one meanwhile wins.
        const lost = await tx.movie.updateMany({
          where: {
            id: existing.id,
            ...(images.poster ? { posterKey: null } : {}),
            ...(images.backdrop ? { backdropKey: null } : {}),
          },
          data,
        });
        if (lost.count === 0) throw new Error('movie changed during the import, try again');
        if (fillGenres) {
          const genreIds = await this.genreIds(tx, movie.genres);
          await tx.movieGenre.createMany({
            data: genreIds.map((genreId) => ({ movieId: existing.id, genreId })),
            skipDuplicates: true,
          });
        }
      });
    } catch (error) {
      for (const key of Object.values(images)) await this.deleteQuietly(key);
      throw error;
    }
    return row(movie.tmdbId, existing.slug, existing.title, 'updated', movie.needsReview, notes);
  }

  // ─── Helpers ───

  /**
   * Downloads a TMDB image and stores it under its derived key. Returns the key, or `null` (with
   * a note) when there is no image or it is not an acceptable file.
   */
  private async uploadImage(
    kind: MovieImageKind,
    path: string | null,
    notes: string[],
  ): Promise<string | null> {
    if (!path) {
      notes.push(`no ${kind} on TMDB`);
      return null;
    }
    const key = tmdbImageKey(kind, path);
    const expectedType = key ? imageContentTypeOfKey(kind, key) : undefined;
    if (!key || !expectedType) {
      notes.push(`${kind} skipped: unsupported file type`);
      return null;
    }
    const image = await this.tmdb.image(path, IMAGE_SIZE[kind]);
    if (image.contentType !== expectedType) {
      notes.push(`${kind} skipped: TMDB sent ${image.contentType || 'no content type'}`);
      return null;
    }
    if (image.body.length < 1 || image.body.length > MOVIE_IMAGES[kind].maxBytes) {
      notes.push(`${kind} skipped: ${image.body.length} bytes is over the limit`);
      return null;
    }
    await this.storage.putObject({ key, body: image.body, contentType: expectedType });
    return key;
  }

  /** The cinema genre ids for these genres, creating the ones that do not exist yet. */
  private async genreIds(tx: Prisma.TransactionClient, genres: MappedGenre[]): Promise<string[]> {
    const ids: string[] = [];
    for (const genre of genres) {
      const found = await tx.genre.findFirst({
        where: { OR: [{ slug: genre.slug }, { name: genre.name }] },
        select: { id: true },
      });
      const id =
        found?.id ??
        (
          await tx.genre.create({
            data: { slug: genre.slug, name: genre.name },
            select: { id: true },
          })
        ).id;
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  private async deleteQuietly(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Could not delete object ${key}: ${reason}`);
    }
  }
}

const pathOf = (movie: MappedMovie, kind: MovieImageKind) =>
  kind === 'poster' ? movie.posterPath : movie.backdropPath;

function row(
  tmdbId: number,
  slug: string,
  title: string,
  action: TmdbImportAction,
  needsReview: boolean,
  notes: string[],
): Row {
  if (needsReview) notes.push('no Vietnamese age rating on TMDB: check the default T13');
  return { tmdbId, slug, title, action, needsReview, notes };
}

import { AgeRating, MovieStatus } from '@ticketify/shared';
import { FakeObjectStorage } from '../../../src/infra/storage/testing/fake-object-storage';
import {
  type TmdbClient,
  TmdbError,
  type TmdbMovieDetails,
} from '../../../src/modules/movies/tmdb/tmdb-client';
import { TmdbImportService } from '../../../src/modules/movies/tmdb/tmdb-import.service';
import { createTestDatabase, type TestDatabase } from '../../support/database';

const TODAY = '2026-12-07';

const details = (id: number, over: Partial<TmdbMovieDetails> = {}): TmdbMovieDetails => ({
  id,
  title: `Phim Thật ${id}`,
  original_title: `Real Movie ${id}`,
  original_language: 'en',
  overview: 'Tóm tắt từ TMDB.',
  runtime: 110,
  release_date: '2026-11-20',
  poster_path: `/poster-${id}.jpg`,
  backdrop_path: `/backdrop-${id}.jpg`,
  genres: [
    { id: 28, name: 'Phim Hành Động' },
    { id: 80, name: 'Phim Hình Sự' },
  ],
  credits: {
    cast: [{ name: 'Diễn Viên A', order: 0 }],
    crew: [{ name: 'Đạo Diễn B', job: 'Director' }],
  },
  release_dates: {
    results: [
      {
        iso_3166_1: 'VN',
        release_dates: [{ certification: 'T16', release_date: '2026-11-28T00:00:00Z', type: 3 }],
      },
    ],
  },
  ...over,
});

/** TMDB stand-in: movies by id, a now-playing list, images as tiny JPEG bodies. */
class FakeTmdb {
  readonly configured = true;
  movies = new Map<number, TmdbMovieDetails>();
  imageCalls = 0;

  nowPlaying() {
    return Promise.resolve({
      results: [...this.movies.values()].map((m) => ({ id: m.id, title: m.title })),
      total_pages: 1,
    });
  }

  movie(id: number) {
    const found = this.movies.get(id);
    return found
      ? Promise.resolve(structuredClone(found))
      : Promise.reject(new TmdbError('not_found', `TMDB /movie/${id}: not found`, 404));
  }

  genres() {
    return Promise.resolve(new Map([[80, 'Phim Hình Sự']]));
  }

  image() {
    this.imageCalls++;
    return Promise.resolve({ body: Buffer.from('jpeg-bytes'), contentType: 'image/jpeg' });
  }
}

describe('TMDB import (real Postgres, fake TMDB and object storage)', () => {
  let db: TestDatabase;
  let storage: FakeObjectStorage;
  let tmdb: FakeTmdb;
  let service: TmdbImportService;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    await db.prisma.movieGenre.deleteMany();
    await db.prisma.movie.deleteMany();
    await db.prisma.genre.deleteMany();
    await db.prisma.genre.create({ data: { slug: 'hanh-dong', name: 'Hành động' } });
    storage = new FakeObjectStorage();
    tmdb = new FakeTmdb();
    tmdb.movies.set(101, details(101));
    tmdb.movies.set(102, details(102));
    service = new TmdbImportService(db.prisma, storage, tmdb as unknown as TmdbClient, () => TODAY);
  });

  const imported = () =>
    db.prisma.movie.findMany({
      where: { tmdbId: { not: null } },
      include: { genres: { include: { genre: true } } },
      orderBy: { tmdbId: 'asc' },
    });

  it('a dry run reports and writes nothing to the database or storage', async () => {
    const report = await service.importNowPlaying({ dryRun: true });
    expect(report).toMatchObject({ dryRun: true, created: 2, updated: 0, skipped: 0, failed: [] });
    expect(await db.prisma.movie.count()).toBe(0);
    expect(await db.prisma.genre.count()).toBe(1);
    expect(storage.puts).toEqual([]);
    expect(tmdb.imageCalls).toBe(0);
  });

  it('imports movies with genres and images, and a second run duplicates nothing', async () => {
    const first = await service.importNowPlaying();
    expect(first).toMatchObject({ created: 2, updated: 0, skipped: 0, failed: [] });

    const [movie] = await imported();
    expect(movie).toMatchObject({
      tmdbId: 101,
      slug: 'phim-that-101',
      title: 'Phim Thật 101',
      originalTitle: 'Real Movie 101',
      duration: 110,
      ageRating: AgeRating.T16,
      status: MovieStatus.NOW_SHOWING,
      director: 'Đạo Diễn B',
      cast: ['Diễn Viên A'],
      language: 'Tiếng Anh',
      subtitle: 'Phụ đề tiếng Việt',
    });
    expect(movie!.releaseDate.toISOString().slice(0, 10)).toBe('2026-11-28');
    expect(movie!.endDate?.toISOString().slice(0, 10)).toBe('2027-01-04');
    // Known genre reused, unknown one created without TMDB's "Phim" prefix.
    expect(movie!.genres.map((g) => g.genre.slug).sort()).toEqual(['hanh-dong', 'hinh-su']);
    expect(await db.prisma.genre.count()).toBe(2);
    expect(movie!.posterKey).toMatch(/^posters\/[0-9a-f-]{36}\.jpg$/);
    expect(storage.bodies.has(movie!.posterKey!)).toBe(true);
    expect(storage.bodies.has(movie!.backdropKey!)).toBe(true);

    const second = await service.importNowPlaying();
    expect(second).toMatchObject({ created: 0, updated: 0, skipped: 2, failed: [] });
    expect(await db.prisma.movie.count()).toBe(2);
    expect(storage.puts).toHaveLength(4);
  });

  it('a re-import keeps what an admin edited and refreshes TMDB facts', async () => {
    await service.importOne(101);
    await db.prisma.movie.update({
      where: { tmdbId: 101 },
      data: {
        title: 'Tên Admin Đặt',
        synopsis: 'Mô tả của admin',
        endDate: new Date('2026-12-31'),
      },
    });
    tmdb.movies.set(101, details(101, { runtime: 115, overview: 'Tóm tắt mới.' }));

    const report = await service.importOne(101);
    expect(report.updated).toBe(1);
    expect(report.movies[0]!.notes).toEqual(
      expect.arrayContaining(['title kept (differs from TMDB)', 'synopsis kept']),
    );
    const movie = await db.prisma.movie.findUniqueOrThrow({ where: { tmdbId: 101 } });
    expect(movie).toMatchObject({
      title: 'Tên Admin Đặt',
      synopsis: 'Mô tả của admin',
      duration: 115,
    });
    expect(movie.endDate?.toISOString().slice(0, 10)).toBe('2026-12-31');
  });

  it('a slug taken by another movie gets the TMDB id appended', async () => {
    await db.prisma.movie.create({
      data: {
        scheduleOpen: true,
        title: 'Phim Thật 101',
        slug: 'phim-that-101',
        duration: 90,
        ageRating: AgeRating.P,
        releaseDate: new Date('2026-01-01'),
      },
    });
    const report = await service.importOne(101);
    expect(report.movies[0]).toMatchObject({ action: 'created', slug: 'phim-that-101-101' });
  });

  it('imports without a poster, skips a movie without runtime and reports an unknown id', async () => {
    tmdb.movies.set(101, details(101, { poster_path: null }));
    tmdb.movies.set(102, details(102, { runtime: 0 }));

    const report = await service.importNowPlaying();
    expect(report).toMatchObject({ created: 1, skipped: 1 });
    expect(report.movies.find((m) => m.tmdbId === 101)!.notes).toContain('no poster on TMDB');
    expect(report.movies.find((m) => m.tmdbId === 102)!.notes).toEqual(['no runtime on TMDB']);
    const movie = await db.prisma.movie.findUniqueOrThrow({ where: { tmdbId: 101 } });
    expect(movie.posterKey).toBeNull();
    expect(movie.backdropKey).not.toBeNull();

    const missing = await service.importOne(999);
    expect(missing.failed).toEqual([{ tmdbId: 999, reason: 'TMDB /movie/999: not found' }]);
  });

  it('without a Vietnamese certification the movie is T13 and flagged for review', async () => {
    tmdb.movies.set(101, details(101, { release_dates: { results: [] } }));
    const report = await service.importOne(101);
    expect(report.movies[0]).toMatchObject({ needsReview: true });
    const movie = await db.prisma.movie.findUniqueOrThrow({ where: { tmdbId: 101 } });
    expect(movie.ageRating).toBe(AgeRating.T13);
  });

  it('a refused token stops the whole run', async () => {
    tmdb.movie = () =>
      Promise.reject(new TmdbError('unauthorized', 'TMDB refused the access token (401)', 401));
    await expect(service.importNowPlaying()).rejects.toThrow('TMDB refused the access token (401)');
  });
});

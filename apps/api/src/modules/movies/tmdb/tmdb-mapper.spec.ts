import { AgeRating, MovieStatus } from '@ticketify/shared';
import type { TmdbMovieDetails, TmdbReleaseDate } from './tmdb-client';
import { importSlug, languageName, mapGenres, mapTmdbMovie, vietnamAgeRating } from './tmdb-mapper';

const TODAY = '2026-12-07';
const GENRE_NAMES = new Map([
  [28, 'Phim Hành Động'],
  [80, 'Phim Hình Sự'],
  [53, 'Phim Gây Cấn'],
]);

const vn = (...dates: Partial<TmdbReleaseDate>[]) => ({
  results: [
    {
      iso_3166_1: 'VN',
      release_dates: dates.map((d) => ({
        certification: '',
        release_date: '2026-11-28T00:00:00.000Z',
        type: 3,
        ...d,
      })),
    },
  ],
});

const details = (over: Partial<TmdbMovieDetails> = {}): TmdbMovieDetails => ({
  id: 1001,
  title: 'Trại Giam Hạnh Phúc',
  original_title: 'Trại Giam Hạnh Phúc',
  original_language: 'vi',
  overview: '  Một trại giam rất khác.  ',
  runtime: 127,
  release_date: '2026-11-20',
  poster_path: '/poster.jpg',
  backdrop_path: '/backdrop.jpg',
  genres: [
    { id: 35, name: 'Phim Hài' },
    { id: 10751, name: 'Phim Gia Đình' },
  ],
  credits: {
    cast: [
      { name: 'B', order: 1 },
      { name: 'A', order: 0 },
    ],
    crew: [
      { name: 'Writer X', job: 'Screenplay' },
      { name: 'Trung Lùn', job: 'Director' },
    ],
  },
  release_dates: vn({ certification: 'T16' }),
  ...over,
});

const mapped = (over: Partial<TmdbMovieDetails> = {}, today = TODAY) => {
  const result = mapTmdbMovie(details(over), GENRE_NAMES, today);
  if (!result.ok) throw new Error(result.reason);
  return result.movie;
};

describe('mapTmdbMovie', () => {
  it('maps a now-playing Vietnamese movie to catalog fields', () => {
    expect(mapped()).toEqual({
      tmdbId: 1001,
      title: 'Trại Giam Hạnh Phúc',
      originalTitle: null,
      synopsis: 'Một trại giam rất khác.',
      duration: 127,
      // The Vietnamese theatrical date wins over the primary release date.
      releaseDate: '2026-11-28',
      endDate: '2027-01-04',
      status: MovieStatus.NOW_SHOWING,
      ageRating: AgeRating.T16,
      needsReview: false,
      director: 'Trung Lùn',
      cast: ['A', 'B'],
      language: 'Tiếng Việt',
      subtitle: null,
      genres: [
        { slug: 'hai', name: 'Hài' },
        { slug: 'gia-dinh', name: 'Gia đình' },
      ],
      posterPath: '/poster.jpg',
      backdropPath: '/backdrop.jpg',
    });
  });

  it('a foreign film keeps its original title and gets Vietnamese subtitles', () => {
    const movie = mapped({
      title: 'Kẻ Trộm Mặt Trăng',
      original_title: 'Moon Thief',
      original_language: 'en',
    });
    expect(movie.originalTitle).toBe('Moon Thief');
    expect(movie.language).toBe('Tiếng Anh');
    expect(movie.subtitle).toBe('Phụ đề tiếng Việt');
  });

  it('a movie opening after today is COMING_SOON and runs 28 days from its release', () => {
    const movie = mapped({ release_dates: vn({ release_date: '2026-12-25T00:00:00.000Z' }) });
    expect(movie.status).toBe(MovieStatus.COMING_SOON);
    expect(movie.endDate).toBe('2027-01-22');
  });

  it('without a Vietnamese release falls back to the primary release date', () => {
    expect(mapped({ release_dates: { results: [] } }).releaseDate).toBe('2026-11-20');
  });

  it('cuts the synopsis to the catalog limit and drops an empty one', () => {
    expect(mapped({ overview: 'x'.repeat(2500) }).synopsis).toHaveLength(2000);
    expect(mapped({ overview: '   ' }).synopsis).toBeNull();
  });

  it.each([0, null])('refuses a movie with runtime %p', (runtime) => {
    expect(mapTmdbMovie(details({ runtime }), GENRE_NAMES, TODAY)).toEqual({
      ok: false,
      reason: 'no runtime on TMDB',
    });
  });
});

describe('vietnamAgeRating', () => {
  const rating = (...certs: string[]) =>
    vietnamAgeRating(
      details({ release_dates: vn(...certs.map((certification) => ({ certification }))) }),
    );

  it.each([
    ['P', AgeRating.P],
    ['K', AgeRating.K],
    ['T13', AgeRating.T13],
    ['T16', AgeRating.T16],
    ['T18', AgeRating.T18],
    ['C', AgeRating.C],
    ['13+', AgeRating.T13],
    ['16+', AgeRating.T16],
    ['18+', AgeRating.T18],
    ['PG', AgeRating.P],
  ])('%s → %s', (cert, expected) => {
    expect(rating(cert)).toBe(expected);
  });

  it('takes the first non-empty certification', () => {
    expect(rating('', 'T18', 'P')).toBe(AgeRating.T18);
  });

  it('missing or unknown → null, and the movie falls back to T13 flagged for review', () => {
    expect(rating('', 'NC-17')).toBeNull();
    const movie = mapped({ release_dates: vn({ certification: '' }) });
    expect(movie.ageRating).toBe(AgeRating.T13);
    expect(movie.needsReview).toBe(true);
  });

  it('ignores certifications of other countries', () => {
    const other = {
      results: [
        { iso_3166_1: 'US', release_dates: [{ certification: 'R', release_date: '', type: 3 }] },
      ],
    };
    expect(vietnamAgeRating(details({ release_dates: other }))).toBeNull();
  });
});

describe('mapGenres', () => {
  it('maps known TMDB genres onto the cinema slugs; others by Vietnamese name, without "Phim"', () => {
    expect(
      mapGenres(
        [
          { id: 28, name: 'Action' },
          { id: 80, name: 'Crime' },
          { id: 999, name: 'Phim Chiến Tranh' },
          { id: 14, name: 'Phim Giả Tượng' },
        ],
        GENRE_NAMES,
      ),
    ).toEqual([
      { slug: 'hanh-dong', name: 'Hành động' },
      { slug: 'hinh-su', name: 'Hình sự' },
      { slug: 'chien-tranh', name: 'Chiến tranh' },
      { slug: 'gia-tuong', name: 'Giả tưởng' },
    ]);
  });

  it('keeps at most five genres and no duplicates', () => {
    const ids = [28, 28, 12, 16, 35, 18, 10751, 27];
    expect(
      mapGenres(
        ids.map((id) => ({ id, name: '' })),
        GENRE_NAMES,
      ),
    ).toHaveLength(5);
  });
});

describe('importSlug', () => {
  it('uses the title slug when it is free', () => {
    expect(importSlug('Trại Giam Hạnh Phúc', 1001, () => false)).toBe('trai-giam-hanh-phuc');
  });

  it('appends the TMDB id when another movie has the slug', () => {
    expect(importSlug('Trại Giam Hạnh Phúc', 1001, (s) => s === 'trai-giam-hanh-phuc')).toBe(
      'trai-giam-hanh-phuc-1001',
    );
  });

  it('a title with no Latin letters falls back to "phim"', () => {
    expect(importSlug('東京物語', 7, () => false)).toBe('phim');
  });
});

describe('languageName', () => {
  it.each([
    ['en', 'Tiếng Anh'],
    ['ko', 'Tiếng Hàn'],
    ['cn', 'Tiếng Quảng Đông'],
    ['xx', null],
  ])('%s → %s', (code, name) => {
    expect(languageName(code)).toBe(name);
  });
});

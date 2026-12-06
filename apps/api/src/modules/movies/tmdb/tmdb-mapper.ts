import { addDays, AgeRating, CATALOG_LIMITS, MovieStatus } from '@ticketify/shared';
import { GENRES } from '../genre-catalog';
import { slugify } from '../slug';
import type { TmdbMovieDetails } from './tmdb-client';

/** How long an imported movie is planned to play, counted from today or its release if later. */
export const DEFAULT_RUN_DAYS = 28;

/** Rating used when TMDB has no Vietnamese certification; the report flags it for review. */
export const FALLBACK_AGE_RATING = AgeRating.T13;

/** TMDB genre ids that are one of the cinema's own genres (genre-catalog.ts). */
const TMDB_TO_GENRE: Record<number, (typeof GENRES)[number]['slug']> = {
  28: 'hanh-dong', // Action
  12: 'phieu-luu', // Adventure
  16: 'hoat-hinh', // Animation
  35: 'hai', // Comedy
  18: 'tam-ly', // Drama
  10751: 'gia-dinh', // Family
  27: 'kinh-di', // Horror
  10749: 'tinh-cam', // Romance
  878: 'khoa-hoc-vien-tuong', // Science Fiction
};

/** Vietnamese certifications as TMDB contributors write them, besides the enum values. */
const CERTIFICATION_ALIASES: Record<string, AgeRating> = {
  '13+': AgeRating.T13,
  '16+': AgeRating.T16,
  '18+': AgeRating.T18,
  PG: AgeRating.P,
};

/** TMDB's Vietnamese genre names that are misspelt. */
const GENRE_NAME_FIXES: Record<number, string> = { 14: 'Giả tưởng' };

/** Language names Intl does not know under TMDB's code. */
const LANGUAGE_NAMES: Record<string, string> = { cn: 'Tiếng Quảng Đông' };

export interface MappedGenre {
  slug: string;
  name: string;
}

/** Catalog fields of one TMDB movie, ready to write. Dates are cinema-calendar `YYYY-MM-DD`. */
export interface MappedMovie {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  synopsis: string | null;
  duration: number;
  releaseDate: string;
  endDate: string;
  status: MovieStatus;
  ageRating: AgeRating;
  /** No usable Vietnamese certification: `ageRating` is the fallback, an admin should check it. */
  needsReview: boolean;
  director: string | null;
  cast: string[];
  language: string | null;
  subtitle: string | null;
  genres: MappedGenre[];
  posterPath: string | null;
  backdropPath: string | null;
}

export type MapResult = { ok: true; movie: MappedMovie } | { ok: false; reason: string };

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/** "Khoa Học Viễn Tưởng" → "Khoa học viễn tưởng", the cinema's own style. */
export const sentenceCase = (name: string) => {
  const lower = name.trim().toLocaleLowerCase('vi');
  return lower.charAt(0).toLocaleUpperCase('vi') + lower.slice(1);
};

/** TMDB genres → cinema genres: the known ones by id, others under their Vietnamese name. */
export function mapGenres(
  genres: { id: number; name: string }[],
  names: ReadonlyMap<number, string>,
): MappedGenre[] {
  const out: MappedGenre[] = [];
  for (const genre of genres) {
    const known = GENRES.find((g) => g.slug === TMDB_TO_GENRE[genre.id]);
    const mapped = known
      ? { slug: known.slug, name: known.name }
      : (() => {
          // TMDB's Vietnamese names read "Phim Hình Sự"; the cinema's genres have no "Phim".
          const raw =
            GENRE_NAME_FIXES[genre.id] ??
            (names.get(genre.id) ?? genre.name).replace(/^phim\s+/iu, '');
          const name = clip(sentenceCase(raw), CATALOG_LIMITS.genreNameMax);
          return { slug: slugify(name), name };
        })();
    if (mapped.slug && !out.some((g) => g.slug === mapped.slug)) out.push(mapped);
  }
  return out.slice(0, CATALOG_LIMITS.genresPerMovieMax);
}

/** The first non-empty Vietnamese certification as an `AgeRating`, or `null`. */
export function vietnamAgeRating(details: TmdbMovieDetails): AgeRating | null {
  const vn = details.release_dates?.results.find((r) => r.iso_3166_1 === 'VN');
  for (const release of vn?.release_dates ?? []) {
    const raw = release.certification.trim().toUpperCase();
    if (!raw) continue;
    if ((Object.values(AgeRating) as string[]).includes(raw)) return raw as AgeRating;
    const alias = CERTIFICATION_ALIASES[raw];
    if (alias) return alias;
  }
  return null;
}

/** Vietnam's theatrical release day when TMDB has one, otherwise the primary release date. */
export function vietnamReleaseDate(details: TmdbMovieDetails): string {
  const vn = details.release_dates?.results.find((r) => r.iso_3166_1 === 'VN');
  const theatrical = vn?.release_dates
    .filter((r) => r.type === 3 && r.release_date)
    .map((r) => r.release_date.slice(0, 10))
    .sort()[0];
  return theatrical ?? details.release_date;
}

export function languageName(code: string): string | null {
  if (LANGUAGE_NAMES[code]) return LANGUAGE_NAMES[code];
  try {
    const name = new Intl.DisplayNames('vi', { type: 'language' }).of(code);
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

/**
 * One TMDB movie → catalog fields. `today` is the cinema's calendar day: a movie released by
 * then is NOW_SHOWING, otherwise COMING_SOON. Movies without a running time cannot be
 * scheduled, so they are refused.
 */
export function mapTmdbMovie(
  details: TmdbMovieDetails,
  genreNames: ReadonlyMap<number, string>,
  today: string,
): MapResult {
  if (!details.runtime || details.runtime <= 0) return { ok: false, reason: 'no runtime on TMDB' };
  if (details.runtime > CATALOG_LIMITS.durationMax) {
    return { ok: false, reason: `runtime ${details.runtime} min is over the limit` };
  }
  const releaseDate = vietnamReleaseDate(details);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate ?? '')) {
    return { ok: false, reason: 'no release date on TMDB' };
  }

  const title = clip(
    details.title.trim() || details.original_title.trim(),
    CATALOG_LIMITS.titleMax,
  );
  const original = details.original_title.trim();
  const overview = details.overview?.trim();
  const certified = vietnamAgeRating(details);
  const vietnamese = details.original_language === 'vi';
  const person = (name: string) => clip(name.trim(), CATALOG_LIMITS.personMax);
  const director = details.credits?.crew.find((c) => c.job === 'Director')?.name;
  const cast = [...(details.credits?.cast ?? [])]
    .sort((a, b) => a.order - b.order)
    .slice(0, 5)
    .map((c) => person(c.name))
    .filter(Boolean);

  return {
    ok: true,
    movie: {
      tmdbId: details.id,
      title,
      originalTitle:
        original && original !== title ? clip(original, CATALOG_LIMITS.titleMax) : null,
      synopsis: overview ? clip(overview, CATALOG_LIMITS.synopsisMax) : null,
      duration: details.runtime,
      releaseDate,
      endDate: addDays(releaseDate > today ? releaseDate : today, DEFAULT_RUN_DAYS),
      status: releaseDate <= today ? MovieStatus.NOW_SHOWING : MovieStatus.COMING_SOON,
      ageRating: certified ?? FALLBACK_AGE_RATING,
      needsReview: certified === null,
      director: director ? person(director) : null,
      cast,
      language: vietnamese ? 'Tiếng Việt' : languageName(details.original_language),
      subtitle: vietnamese ? null : 'Phụ đề tiếng Việt',
      genres: mapGenres(details.genres, genreNames),
      posterPath: details.poster_path,
      backdropPath: details.backdrop_path,
    },
  };
}

/** Slug for a new movie: from the title, or `{base}-{tmdbId}` when another movie has it. */
export function importSlug(
  title: string,
  tmdbId: number,
  isTaken: (slug: string) => boolean,
): string {
  const base = slugify(title) || 'phim';
  return isTaken(base) ? `${base}-${tmdbId}` : base;
}

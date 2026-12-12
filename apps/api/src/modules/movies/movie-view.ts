import type { AdminMovie, Genre as GenreView, Movie as MovieView } from '@ticketify/shared';
import { formatIsoDate } from '../../common/calendar-date';
import type { Genre, Prisma } from '../../generated/prisma/client';
import type { StorageService } from '../../infra/storage/storage.service';

export const MOVIE_INCLUDE = {
  genres: { include: { genre: true } },
} satisfies Prisma.MovieInclude;

export type MovieWithGenres = Prisma.MovieGetPayload<{ include: typeof MOVIE_INCLUDE }>;

/** Newest release first; title breaks ties, id keeps pages stable. */
export const MOVIE_ORDER = [
  { releaseDate: 'desc' },
  { title: 'asc' },
  { id: 'asc' },
] satisfies Prisma.MovieOrderByWithRelationInput[];

export const toGenreView = (genre: Genre): GenreView => ({
  id: genre.id,
  name: genre.name,
  slug: genre.slug,
});

/** Presigned GETs of a movie's two images (`null` for one it does not have). */
export interface MovieImageUrls {
  posterUrl: string | null;
  backdropUrl: string | null;
}

/** Signs both images of a movie; a missing one stays `null`. */
export async function movieImageUrls(
  storage: StorageService,
  movie: Pick<MovieWithGenres, 'posterKey' | 'backdropKey'>,
): Promise<MovieImageUrls> {
  const [posterUrl, backdropUrl] = await Promise.all([
    storage.imageUrl(movie.posterKey),
    storage.imageUrl(movie.backdropKey),
  ]);
  return { posterUrl, backdropUrl };
}

export function toMovieView(movie: MovieWithGenres, images: MovieImageUrls): MovieView {
  return {
    id: movie.id,
    title: movie.title,
    originalTitle: movie.originalTitle,
    slug: movie.slug,
    synopsis: movie.synopsis,
    duration: movie.duration,
    ageRating: movie.ageRating,
    status: movie.status,
    releaseDate: formatIsoDate(movie.releaseDate),
    endDate: movie.endDate ? formatIsoDate(movie.endDate) : null,
    director: movie.director,
    cast: movie.cast,
    language: movie.language,
    subtitle: movie.subtitle,
    trailerUrl: movie.trailerUrl,
    posterUrl: images.posterUrl,
    backdropUrl: images.backdropUrl,
    genres: movie.genres
      .map((link) => toGenreView(link.genre))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
  };
}

export function toAdminMovieView(movie: MovieWithGenres, images: MovieImageUrls): AdminMovie {
  return {
    ...toMovieView(movie, images),
    posterKey: movie.posterKey,
    backdropKey: movie.backdropKey,
    ticketSurcharge: movie.ticketSurcharge,
    scheduleOpen: movie.scheduleOpen,
    createdAt: movie.createdAt.toISOString(),
    updatedAt: movie.updatedAt.toISOString(),
  };
}

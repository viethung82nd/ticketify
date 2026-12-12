import {
  type AdminGenre,
  adminGenreSchema,
  type AdminMovie,
  adminMovieSchema,
  CATALOG_LIMITS,
  type CreateMovieRequest,
  type Genre,
  type GenreRequest,
  genreSchema,
  type Movie,
  type MovieListQuery,
  type TmdbImportReport,
  tmdbImportReportSchema,
  type TmdbImportRequest,
  movieSchema,
  type Page,
  pageSchema,
  type BackdropUploadRequest,
  type PosterUpload,
  type PosterUploadRequest,
  posterUploadSchema,
  type SchedulableMovie,
  schedulableMovieSchema,
  type UpdateMovieRequest,
} from '@ticketify/shared';
import axios from 'axios';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

const moviePageSchema = pageSchema(movieSchema);
const adminMoviePageSchema = pageSchema(adminMovieSchema);

/** Drops empty values so the API sees only the filters actually set. */
function toParams(query: Partial<MovieListQuery>): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== ''),
  );
}

// ─── Public ───

export async function listMovies(query: Partial<MovieListQuery>): Promise<Page<Movie>> {
  const res = await apiClient.get<unknown>('/movies', { params: toParams(query) });
  return moviePageSchema.parse(res.data);
}

/** Safety stop: 100 pages × 50 is far more than one cinema ever shows. */
const MAX_PAGES = 100;
const byTitle = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

/**
 * Every movie the public list shows (COMING_SOON and NOW_SHOWING; ENDED is hidden by the API),
 * page by page at the largest page size, sorted by Vietnamese title. One cinema has at most a
 * few hundred movies, so a handful of requests.
 */
export async function listAllCurrentMovies(): Promise<Movie[]> {
  const movies: Movie[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await listMovies({ page, pageSize: CATALOG_LIMITS.pageSizeMax });
    movies.push(...result.items);
    if (result.items.length === 0 || movies.length >= result.total) break;
  }
  return movies.sort((a, b) => byTitle.compare(a.title, b.title));
}

export async function getMovie(slug: string): Promise<Movie> {
  const res = await apiClient.get<unknown>(`/movies/${encodeURIComponent(slug)}`);
  return movieSchema.parse(res.data);
}

export async function listGenres(): Promise<Genre[]> {
  const res = await apiClient.get<unknown>('/genres');
  return z.array(genreSchema).parse(res.data);
}

// ─── Admin: movies ───

export async function listAdminMovies(query: Partial<MovieListQuery>): Promise<Page<AdminMovie>> {
  const res = await apiClient.get<unknown>('/admin/movies', { params: toParams(query) });
  return adminMoviePageSchema.parse(res.data);
}

export async function getAdminMovie(id: string): Promise<AdminMovie> {
  const res = await apiClient.get<unknown>(`/admin/movies/${id}`);
  return adminMovieSchema.parse(res.data);
}

export async function createMovie(body: CreateMovieRequest): Promise<AdminMovie> {
  const res = await apiClient.post<unknown>('/admin/movies', body);
  return adminMovieSchema.parse(res.data);
}

export async function updateMovie(id: string, body: UpdateMovieRequest): Promise<AdminMovie> {
  const res = await apiClient.patch<unknown>(`/admin/movies/${id}`, body);
  return adminMovieSchema.parse(res.data);
}

export async function deleteMovie(id: string): Promise<void> {
  await apiClient.delete(`/admin/movies/${id}`);
}

/** Imports TMDB now-playing movies (catalog only); the token stays on the server. */
export async function importTmdbMovies(body: TmdbImportRequest): Promise<TmdbImportReport> {
  const res = await apiClient.post<unknown>('/admin/movies/import-tmdb', body);
  return tmdbImportReportSchema.parse(res.data);
}

// ─── Admin: genres ───

export async function listAdminGenres(): Promise<AdminGenre[]> {
  const res = await apiClient.get<unknown>('/admin/genres');
  return z.array(adminGenreSchema).parse(res.data);
}

export async function createGenre(body: GenreRequest): Promise<Genre> {
  const res = await apiClient.post<unknown>('/admin/genres', body);
  return genreSchema.parse(res.data);
}

export async function renameGenre(id: string, body: GenreRequest): Promise<Genre> {
  const res = await apiClient.patch<unknown>(`/admin/genres/${id}`, body);
  return genreSchema.parse(res.data);
}

export async function deleteGenre(id: string): Promise<void> {
  await apiClient.delete(`/admin/genres/${id}`);
}

// ─── Image upload (poster, backdrop) ───

export async function presignPoster(body: PosterUploadRequest): Promise<PosterUpload> {
  const res = await apiClient.post<unknown>('/admin/uploads/poster', body);
  return posterUploadSchema.parse(res.data);
}

export async function presignBackdrop(body: BackdropUploadRequest): Promise<PosterUpload> {
  const res = await apiClient.post<unknown>('/admin/uploads/backdrop', body);
  return posterUploadSchema.parse(res.data);
}

/**
 * PUTs the file straight to object storage. Uses bare axios, not `apiClient`: an
 * `Authorization` header would clash with the presigned signature, and the URL is not the API.
 * `Content-Type` and the body size must equal what was signed, or storage answers 403.
 */
export async function putToStorage(
  uploadUrl: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  await axios.put(uploadUrl, file, {
    headers: { 'Content-Type': file.type },
    onUploadProgress: (event) => {
      if (event.total) onProgress(Math.round((event.loaded / event.total) * 100));
    },
  });
}

/** Movies open for scheduling and not ENDED: the choices of every showtime form. */
export async function listSchedulableMovies(): Promise<SchedulableMovie[]> {
  const res = await apiClient.get<unknown>('/manager/cinemas/schedulable-movies');
  return z.array(schedulableMovieSchema).parse(res.data);
}

/** ADMIN: open or lock a movie for new showtimes (`PATCH /admin/movies/:id/schedule`). */
export async function setMovieSchedule(id: string, open: boolean): Promise<AdminMovie> {
  const res = await apiClient.patch<unknown>(`/admin/movies/${id}/schedule`, { open });
  return adminMovieSchema.parse(res.data);
}

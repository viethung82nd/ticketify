/**
 * Minimal TMDB API v3 client, server-side only. The token travels in the Authorization header
 * and nowhere else: never in a URL, a log line or an error message.
 */

/** Images are served from a separate CDN host, not the API base. */
export const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p';

const REQUEST_TIMEOUT_MS = 10_000;
/** A Retry-After longer than this is not worth waiting for in an import run. */
const MAX_RETRY_AFTER_SECONDS = 10;

export type TmdbErrorKind = 'unauthorized' | 'not_found' | 'rate_limited' | 'timeout' | 'http';

export class TmdbError extends Error {
  constructor(
    readonly kind: TmdbErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'TmdbError';
  }
}

export interface TmdbGenre {
  id: number;
  name: string;
}

/** One result of `/movie/now_playing`. */
export interface TmdbListMovie {
  id: number;
  title: string;
}

export interface TmdbReleaseDate {
  certification: string;
  /** ISO instant, e.g. `2026-11-28T00:00:00.000Z`. */
  release_date: string;
  /** 1 premiere, 2 limited, 3 theatrical, 4 digital, 5 physical, 6 TV. */
  type: number;
}

/** `/movie/{id}?append_to_response=credits,release_dates`. */
export interface TmdbMovieDetails {
  id: number;
  title: string;
  original_title: string;
  original_language: string;
  overview: string | null;
  runtime: number | null;
  release_date: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: TmdbGenre[];
  credits?: {
    cast: { name: string; order: number }[];
    crew: { name: string; job: string }[];
  };
  release_dates?: {
    results: { iso_3166_1: string; release_dates: TmdbReleaseDate[] }[];
  };
}

export interface TmdbImage {
  body: Buffer;
  contentType: string;
}

export interface TmdbClientOptions {
  token: string | undefined;
  baseUrl: string;
  /** Injected in tests; the global `fetch` otherwise. */
  fetchFn?: typeof fetch;
  /** Injected in tests so a 429 retry does not really wait. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TmdbClient {
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private genreCache: Promise<Map<number, string>> | undefined;

  constructor(private readonly options: TmdbClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  get configured(): boolean {
    return Boolean(this.options.token);
  }

  nowPlaying(page = 1): Promise<{ results: TmdbListMovie[]; total_pages: number }> {
    return this.get('/movie/now_playing', { page: String(page), region: 'VN' });
  }

  /** Details with credits and release dates in one call (`append_to_response`). */
  movie(id: number): Promise<TmdbMovieDetails> {
    return this.get(`/movie/${id}`, { append_to_response: 'credits,release_dates' });
  }

  /** TMDB genre id → Vietnamese name, fetched once per client (one import run). */
  genres(): Promise<Map<number, string>> {
    this.genreCache ??= this.get<{ genres: TmdbGenre[] }>('/genre/movie/list', {}).then(
      (body) => new Map(body.genres.map((genre) => [genre.id, genre.name])),
      (error: unknown) => {
        this.genreCache = undefined;
        throw error;
      },
    );
    return this.genreCache;
  }

  /** Downloads `/{size}{path}` from the image CDN (no token: the CDN is public). */
  async image(path: string, size: 'w500' | 'w1280'): Promise<TmdbImage> {
    const response = await this.request(`${TMDB_IMAGE_BASE_URL}/${size}${path}`, {});
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    return { body: Buffer.from(await response.arrayBuffer()), contentType };
  }

  private async get<T>(path: string, query: Record<string, string>): Promise<T> {
    const token = this.options.token;
    if (!token) {
      throw new TmdbError('unauthorized', 'TMDB_READ_ACCESS_TOKEN is not set');
    }
    const url = new URL(`${this.options.baseUrl.replace(/\/+$/, '')}${path}`);
    url.searchParams.set('language', 'vi-VN');
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await this.request(url.toString(), {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    });
    return (await response.json()) as T;
  }

  /** One GET; a 429 is retried once after Retry-After, every other failure is a `TmdbError`. */
  private async request(url: string, headers: Record<string, string>): Promise<Response> {
    // The path only: query strings are harmless here, but keep messages short and token-free.
    const where = new URL(url).pathname;
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          headers,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new TmdbError('timeout', `TMDB ${where} timed out after ${REQUEST_TIMEOUT_MS} ms`);
        }
        throw new TmdbError('http', `TMDB ${where} could not be reached (${name || 'error'})`);
      }
      if (response.ok) return response;

      const status = response.status;
      if (status === 429 && attempt === 1) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1;
        await this.sleep(Math.min(seconds, MAX_RETRY_AFTER_SECONDS) * 1000);
        continue;
      }
      if (status === 401) {
        throw new TmdbError('unauthorized', 'TMDB refused the access token (401)', status);
      }
      if (status === 404) throw new TmdbError('not_found', `TMDB ${where}: not found`, status);
      if (status === 429) {
        throw new TmdbError('rate_limited', `TMDB ${where}: rate limited (429) twice`, status);
      }
      throw new TmdbError('http', `TMDB ${where} answered ${status}`, status);
    }
  }
}

import { TmdbClient, TmdbError } from './tmdb-client';

const TOKEN = 'test-token-0123456789-abcdef';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function clientWith(...responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  // The client only ever passes a string URL.
  const fetchFn = jest.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const sleep = jest.fn(() => Promise.resolve());
  const client = new TmdbClient({
    token: TOKEN,
    baseUrl: 'https://api.themoviedb.org/3/',
    fetchFn: fetchFn as typeof fetch,
    sleep,
  });
  return { client, calls, sleep };
}

const errorOf = async (work: Promise<unknown>): Promise<TmdbError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof TmdbError) return error;
    throw error;
  }
  throw new Error('expected a TmdbError');
};

describe('TmdbClient', () => {
  it('sends the token as a bearer header only, with vi-VN and region VN', async () => {
    const { client, calls } = clientWith(
      json({ results: [{ id: 1, title: 'A' }], total_pages: 1 }),
    );
    await expect(client.nowPlaying(2)).resolves.toEqual({
      results: [{ id: 1, title: 'A' }],
      total_pages: 1,
    });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe('/3/movie/now_playing');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      language: 'vi-VN',
      page: '2',
      region: 'VN',
    });
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('asks for credits and release dates with the details', async () => {
    const { client, calls } = clientWith(json({ id: 7 }));
    await client.movie(7);
    expect(new URL(calls[0]!.url).searchParams.get('append_to_response')).toBe(
      'credits,release_dates',
    );
  });

  it('fetches the genre list once per client', async () => {
    const { client, calls } = clientWith(json({ genres: [{ id: 28, name: 'Phim Hành Động' }] }));
    await client.genres();
    const genres = await client.genres();
    expect(genres.get(28)).toBe('Phim Hành Động');
    expect(calls).toHaveLength(1);
  });

  it('refuses to call without a token', async () => {
    const fetchFn = jest.fn();
    const client = new TmdbClient({ token: undefined, baseUrl: 'https://x', fetchFn });
    expect(client.configured).toBe(false);
    const error = await errorOf(client.nowPlaying());
    expect(error.kind).toBe('unauthorized');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('a 401 is "unauthorized" and the message never holds the token', async () => {
    const { client } = clientWith(json({ status_message: 'Invalid API key' }, 401));
    const error = await errorOf(client.nowPlaying());
    expect(error).toMatchObject({ kind: 'unauthorized', status: 401 });
    expect(error.message).not.toContain(TOKEN);
  });

  it('a 404 is "not_found"', async () => {
    const { client } = clientWith(json({}, 404));
    expect((await errorOf(client.movie(9))).kind).toBe('not_found');
  });

  it('retries a 429 once after Retry-After (capped), then succeeds', async () => {
    const { client, sleep } = clientWith(json({}, 429, { 'retry-after': '60' }), json({ id: 3 }));
    await expect(client.movie(3)).resolves.toEqual({ id: 3 });
    expect(sleep).toHaveBeenCalledWith(10_000);
  });

  it('a second 429 fails as "rate_limited"', async () => {
    const { client } = clientWith(json({}, 429, { 'retry-after': '1' }), json({}, 429));
    expect((await errorOf(client.movie(3))).kind).toBe('rate_limited');
  });

  it('a timeout is "timeout"', async () => {
    const timeout = new Error('timed out');
    timeout.name = 'TimeoutError';
    const { client } = clientWith(timeout);
    expect((await errorOf(client.movie(3))).kind).toBe('timeout');
  });

  it('downloads images from the CDN without the token', async () => {
    const { client, calls } = clientWith(
      new Response(Buffer.from('jpeg'), { headers: { 'content-type': 'image/jpeg' } }),
    );
    const image = await client.image('/p.jpg', 'w500');
    expect(calls[0]!.url).toBe('https://image.tmdb.org/t/p/w500/p.jpg');
    expect(calls[0]!.init?.headers).toEqual({});
    expect(image).toEqual({ body: Buffer.from('jpeg'), contentType: 'image/jpeg' });
  });
});

import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect } from '@playwright/test';
import { API_URL } from '../../playwright.config';

/** The seeded admin (prisma/seed.ts); its password is the one the database was seeded with. */
const ADMIN = {
  email: 'admin@ticketify.local',
  password: process.env.E2E_ADMIN_PASSWORD ?? 'dev-admin-password',
};

export interface Scene {
  movie: { id: string; slug: string; title: string };
  room: { id: string; name: string };
  showtime: { id: string; startsAt: string };
  /** `YYYY-MM-DD` of the showtime on the cinema's calendar. */
  date: string;
  user: { email: string; password: string; fullName: string };
}

/** Tomorrow in Vietnam, `YYYY-MM-DD`. */
const tomorrowInVietnam = (): string =>
  new Date(Date.now() + (7 + 24) * 3_600_000).toISOString().slice(0, 10);

/**
 * Everything the flow needs, made through the API as an admin would: a new movie (the seed has
 * movies only when it can reach TMDB, and CI cannot), a fresh 4 × 6 room (so a rerun never meets
 * an earlier run's showtime), one showtime in it tomorrow evening, and a new customer account.
 */
export async function createScene(request: APIRequestContext): Promise<Scene> {
  const login = await request.post(`${API_URL}/auth/login`, { data: ADMIN });
  expect(login.status(), 'admin login (E2E_ADMIN_PASSWORD = the seed password)').toBe(200);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { Authorization: `Bearer ${accessToken}` };

  // The seed has two cinemas, so the room must say which one: the seed's MAIN.
  const cinemas = (await (await request.get(`${API_URL}/cinemas`)).json()) as {
    id: string;
    code: string;
  }[];
  const cinema = cinemas.find((c) => c.code === 'MAIN');
  expect(cinema, 'the seed has the MAIN cinema, ACTIVE').toBeDefined();

  const tag = randomUUID().slice(0, 8);
  const movieRes = await request.post(`${API_URL}/admin/movies`, {
    headers,
    data: {
      title: `Phim E2E ${tag}`,
      duration: 100,
      ageRating: 'P',
      status: 'NOW_SHOWING',
      releaseDate: '2026-01-01',
      genreIds: [],
    },
  });
  expect(movieRes.status()).toBe(201);
  const movie = (await movieRes.json()) as Scene['movie'];
  // A new movie starts locked for scheduling.
  const openRes = await request.patch(`${API_URL}/admin/movies/${movie.id}/schedule`, {
    headers,
    data: { open: true },
  });
  expect(openRes.status()).toBe(200);

  const roomRes = await request.post(`${API_URL}/admin/rooms`, {
    headers,
    data: { name: `Phòng E2E ${tag}`, rows: 4, cols: 6, cinemaId: cinema!.id },
  });
  expect(roomRes.status()).toBe(201);
  const room = (await roomRes.json()) as Scene['room'];

  const date = tomorrowInVietnam();
  const showtimeRes = await request.post(`${API_URL}/admin/showtimes`, {
    headers,
    data: { movieId: movie.id, roomId: room.id, startsAt: `${date}T19:30:00+07:00` },
  });
  expect(showtimeRes.status()).toBe(201);
  const showtime = (await showtimeRes.json()) as Scene['showtime'];

  const user = {
    email: `e2e-${tag}@test.local`,
    password: 'e2e-Password-123',
    fullName: 'Khách E2E',
  };
  const register = await request.post(`${API_URL}/auth/register`, {
    data: { ...user, acceptTerms: true },
  });
  expect(register.status()).toBe(201);

  return { movie, room, showtime, date, user };
}

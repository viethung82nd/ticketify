import { type APIRequestContext, expect } from '@playwright/test';
import type { Booking } from '@ticketify/shared';
import { DEMO } from '../../../api/prisma/demo/config';
import { API_URL } from '../playwright.demo.config';

/**
 * Reads the backend's own answer for what the browser shows: the demo never trusts the DOM alone
 * for a state change, and never writes to the database itself.
 */
export type Headers = { Authorization: string };

export async function signIn(request: APIRequestContext, email: string): Promise<Headers> {
  const res = await request.post(`${API_URL}/auth/login`, {
    data: { email, password: DEMO.password },
  });
  expect(res.status(), `login ${email}`).toBe(200);
  const { accessToken } = (await res.json()) as { accessToken: string };
  return { Authorization: `Bearer ${accessToken}` };
}

export interface MapSeat {
  id: string;
  label: string;
  status: 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED';
  type: string;
}

export async function seatMap(request: APIRequestContext, showtimeId: string): Promise<MapSeat[]> {
  const res = await request.get(`${API_URL}/showtimes/${showtimeId}/seats`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { seats: MapSeat[] }).seats;
}

export async function seatStatus(
  request: APIRequestContext,
  showtimeId: string,
  labels: string[],
): Promise<string[]> {
  const seats = await seatMap(request, showtimeId);
  return labels.map((label) => seats.find((seat) => seat.label === label)?.status ?? 'MISSING');
}

export async function booking(
  request: APIRequestContext,
  headers: Headers,
  id: string,
): Promise<{ status: number; body: Booking }> {
  const res = await request.get(`${API_URL}/bookings/${id}`, { headers });
  return { status: res.status(), body: (await res.json()) as Booking };
}

/** `YYYY-MM-DD` in Vietnam, `days` from today. */
export const vnDate = (days: number): string =>
  new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

export interface ShowtimePick {
  movie: { id: string; slug: string; title: string };
  showtimeId: string;
  startsAt: string;
  roomName: string;
  date: string;
}

interface ListedShowtime {
  id: string;
  startsAt: string;
  room: { name: string };
  cinema: { code?: string; name: string };
}

/**
 * An evening showtime tomorrow at the MAIN cinema, for the `index`-th movie now showing that has
 * one. Tomorrow keeps clear of online sales closing; different scenarios take different movies so
 * that none sees another's seats.
 */
export async function eveningShowtime(
  request: APIRequestContext,
  index: number,
): Promise<ShowtimePick> {
  const date = vnDate(1);
  const cinemas = (await (await request.get(`${API_URL}/cinemas`)).json()) as {
    id: string;
    code: string;
  }[];
  const main = cinemas.find((c) => c.code === 'MAIN');
  expect(main, 'the seeded MAIN cinema').toBeDefined();
  const movies = (
    (await (await request.get(`${API_URL}/movies?status=NOW_SHOWING&pageSize=50`)).json()) as {
      items: ShowtimePick['movie'][];
    }
  ).items;

  const picks: ShowtimePick[] = [];
  for (const movie of movies) {
    const res = await request.get(
      `${API_URL}/showtimes?movieId=${movie.id}&date=${date}&cinemaId=${main!.id}`,
    );
    const list = (await res.json()) as ListedShowtime[];
    const evening = list.find(
      (s) => (new Date(s.startsAt).getUTCHours() + 7) % 24 >= 18 && s.room.name !== 'Phòng Demo',
    );
    if (evening) {
      picks.push({
        movie,
        showtimeId: evening.id,
        startsAt: evening.startsAt,
        roomName: evening.room.name,
        date,
      });
    }
    if (picks.length > index) return picks[index]!;
  }
  throw new Error(`No evening showtime tomorrow for movie #${index}: run pnpm demo:setup again`);
}

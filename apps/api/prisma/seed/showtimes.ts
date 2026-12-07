import { addDays, cinemaDateOf, cinemaInstantOf } from '@ticketify/shared';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { CinemaCalendar, classifyDay } from '../../src/modules/pricing/cinema-calendar';
import { showtimeEndsAt } from '../../src/modules/showtimes/showtime-rules';

/** The seed keeps this many days of showtimes ahead, starting today (cinema wall clock). */
export const SHOWTIME_DAYS = 7;
/** First showtime of the day in the first room; each next room starts 30 minutes later. */
const OPENING_MINUTES = 9 * 60;
const ROOM_STAGGER_MINUTES = 30;
/** No showtime starts after 22:30. */
const LAST_START_MINUTES = 22 * 60 + 30;
/** Start times are on the quarter hour, like a real schedule. */
const STEP_MINUTES = 15;

export interface PlannedShowtime {
  roomName: string;
  movieSlug: string;
  startsAt: Date;
  endsAt: Date;
}

/** `releaseDate` is a cinema day (YYYY-MM-DD). */
export interface PlanMovie {
  slug: string;
  duration: number;
  releaseDate: string;
  status: 'COMING_SOON' | 'NOW_SHOWING' | 'ENDED';
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * A deterministic week of showtimes: each room plays films back to back from the morning until
 * the last start, the next film starting on the first quarter hour after the room is free
 * (film + cleaning). Films take turns in seed order, so with more slots than films every film
 * plays every day. A film plays from its release date on and never once ENDED.
 */
export function planShowtimes(input: {
  today: string;
  days: number;
  timeZone: string;
  cleanupMinutes: number;
  rooms: string[];
  movies: PlanMovie[];
}): PlannedShowtime[] {
  const plan: PlannedShowtime[] = [];
  for (let d = 0; d < input.days; d++) {
    const date = addDays(input.today, d);
    const playing = input.movies.filter(
      (movie) => movie.status !== 'ENDED' && movie.releaseDate <= date,
    );
    if (playing.length === 0) continue;
    // Shift the rotation by day, so the same film is not always the first of the morning.
    let turn = d * 3;
    input.rooms.forEach((roomName, r) => {
      let minutes = OPENING_MINUTES + r * ROOM_STAGGER_MINUTES;
      while (minutes <= LAST_START_MINUTES) {
        const movie = playing[turn % playing.length]!;
        turn++;
        const startsAt = cinemaInstantOf(date, hhmm(minutes), input.timeZone);
        const endsAt = showtimeEndsAt(startsAt, movie.duration, input.cleanupMinutes);
        plan.push({ roomName, movieSlug: movie.slug, startsAt, endsAt });
        const busy = movie.duration + input.cleanupMinutes;
        minutes = Math.ceil((minutes + busy) / STEP_MINUTES) * STEP_MINUTES;
      }
    });
  }
  return plan;
}

/**
 * Creates the planned showtimes that are still in the future, as `POST /admin/showtimes` would:
 * a ShowtimeSeat for every active seat, at the price of its seat type on that day type (holiday
 * beats weekend). A slot whose room already has a non-cancelled showtime overlapping it is
 * skipped, so re-runs add only the new days and showtimes an admin made are never touched.
 */
export async function seedShowtimes(
  prisma: PrismaClient,
  options: {
    now: Date;
    timeZone: string;
    cleanupMinutes: number;
    rooms: string[];
    movies: PlanMovie[];
  },
): Promise<string> {
  const calendar = new CinemaCalendar(options.timeZone);
  const plan = planShowtimes({
    today: cinemaDateOf(options.now, options.timeZone),
    days: SHOWTIME_DAYS,
    timeZone: options.timeZone,
    cleanupMinutes: options.cleanupMinutes,
    rooms: options.rooms,
    movies: options.movies,
  });

  const rooms = new Map(
    (await prisma.room.findMany({ where: { name: { in: options.rooms } } })).map((room) => [
      room.name,
      room,
    ]),
  );
  const movies = new Map(
    (
      await prisma.movie.findMany({
        where: { slug: { in: options.movies.map((movie) => movie.slug) } },
        select: { id: true, slug: true, status: true, duration: true },
      })
    ).map((movie) => [movie.slug, movie]),
  );
  const prices = await prisma.seatPrice.findMany();
  const priceOf = (seatType: string, dayType: string) => {
    const row = prices.find((p) => p.seatType === seatType && p.dayType === dayType);
    if (!row) throw new Error(`No seed price for ${seatType} seats on ${dayType} days`);
    return row.price;
  };

  let created = 0;
  let skipped = 0;
  for (const slot of plan) {
    const room = rooms.get(slot.roomName);
    const movie = movies.get(slot.movieSlug);
    // In the past, or the film was ended / shortened by an admin since the seed wrote it.
    if (
      !room ||
      !movie ||
      movie.status === 'ENDED' ||
      slot.startsAt.getTime() <= options.now.getTime()
    ) {
      skipped++;
      continue;
    }
    const endsAt = showtimeEndsAt(slot.startsAt, movie.duration, options.cleanupMinutes);
    const overlapping = await prisma.showtime.findFirst({
      where: {
        roomId: room.id,
        status: { not: 'CANCELLED' },
        startsAt: { lt: endsAt },
        endsAt: { gt: slot.startsAt },
      },
      select: { id: true },
    });
    if (overlapping) {
      skipped++;
      continue;
    }

    const day = calendar.dayOf(slot.startsAt);
    const holiday = await prisma.holiday.findUnique({ where: { date: new Date(day.date) } });
    const dayType = classifyDay(day, holiday !== null);
    const seats = await prisma.seat.findMany({
      where: { roomId: room.id, isActive: true },
      select: { id: true, type: true },
    });
    await prisma.$transaction(async (tx) => {
      const showtime = await tx.showtime.create({
        data: { movieId: movie.id, roomId: room.id, startsAt: slot.startsAt, endsAt },
        select: { id: true },
      });
      await tx.showtimeSeat.createMany({
        data: seats.map((seat) => ({
          showtimeId: showtime.id,
          seatId: seat.id,
          price: priceOf(seat.type, dayType),
        })),
      });
    });
    created++;
  }
  return `${created} showtimes created, ${skipped} skipped (past, overlapping or ended)`;
}

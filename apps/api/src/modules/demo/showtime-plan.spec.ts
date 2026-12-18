import { cinemaDateOf, cinemaTimeOf } from '@ticketify/shared';
import { buildRoomLayout, ROOMS } from '../../../prisma/seed/data';
import { type PlanMovie, planShowtimes } from './showtime-plan';

/** Every case the planner meets: on show, released mid-week, ended, released after the week. */
const MOVIES: PlanMovie[] = [
  { slug: 'dang-chieu', duration: 112, releaseDate: '2026-10-10', status: 'NOW_SHOWING' },
  { slug: 'dai', duration: 168, releaseDate: '2026-11-20', status: 'NOW_SHOWING' },
  { slug: 'ngan', duration: 85, releaseDate: '2026-11-28', status: 'NOW_SHOWING' },
  { slug: 'giua-tuan', duration: 101, releaseDate: '2026-12-04', status: 'COMING_SOON' },
  { slug: 'da-ket-thuc', duration: 95, releaseDate: '2026-08-01', status: 'ENDED' },
  { slug: 'sau-tuan', duration: 120, releaseDate: '2026-12-20', status: 'COMING_SOON' },
];

const TZ = 'Asia/Ho_Chi_Minh';
const ROOM_NAMES = ROOMS.map((room) => room.name);
const plan = planShowtimes({
  today: '2026-12-01',
  days: 7,
  timeZone: TZ,
  cleanupMinutes: 15,
  rooms: ROOM_NAMES,
  movies: MOVIES,
});
const movieOf = (slug: string) => MOVIES.find((movie) => movie.slug === slug)!;

describe('seed rooms', () => {
  it('have unique names and layouts buildRoomLayout accepts', () => {
    expect(new Set(ROOM_NAMES).size).toBe(ROOMS.length);
    for (const room of ROOMS) {
      expect(buildRoomLayout(room.rows, room.cols)).toHaveLength(room.rows * room.cols);
    }
  });
});

describe('planShowtimes', () => {
  it('never overlaps two showtimes in one room (film + 15 min cleaning)', () => {
    for (const room of ROOM_NAMES) {
      const slots = plan
        .filter((slot) => slot.roomName === room)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
      for (let i = 1; i < slots.length; i++) {
        expect(slots[i]!.startsAt.getTime()).toBeGreaterThanOrEqual(slots[i - 1]!.endsAt.getTime());
      }
    }
  });

  it('starts between 09:00 and 22:30 on the quarter hour, cinema time', () => {
    for (const slot of plan) {
      const time = cinemaTimeOf(slot.startsAt, TZ);
      expect(time >= '09:00' && time <= '22:30').toBe(true);
      expect(Number(time.slice(3)) % 15).toBe(0);
    }
  });

  it('ends after the film plus the cleaning time', () => {
    for (const slot of plan) {
      const minutes = (slot.endsAt.getTime() - slot.startsAt.getTime()) / 60_000;
      expect(minutes).toBe(movieOf(slot.movieSlug).duration + 15);
    }
  });

  it('plays every released film every day, and never an ENDED or unreleased one', () => {
    for (let d = 1; d <= 7; d++) {
      const date = `2026-12-0${d}`;
      const playing = new Set(
        plan.filter((slot) => cinemaDateOf(slot.startsAt, TZ) === date).map((s) => s.movieSlug),
      );
      const expected = MOVIES.filter((m) => m.status !== 'ENDED' && m.releaseDate <= date);
      expect([...playing].sort()).toEqual(expected.map((m) => m.slug).sort());
    }
  });

  it('is the same plan on every run', () => {
    const again = planShowtimes({
      today: '2026-12-01',
      days: 7,
      timeZone: TZ,
      cleanupMinutes: 15,
      rooms: ROOM_NAMES,
      movies: MOVIES,
    });
    expect(again).toEqual(plan);
  });
});

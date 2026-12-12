import {
  type AdminShowtime,
  CinemaErrorCode,
  type CreatedShowtime,
  RoomErrorCode,
  Role,
  type ScheduleCopyProblem,
  type ScheduleCopyResult,
  ShowtimeErrorCode,
  type ShowtimePreview,
} from '@ticketify/shared';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, PRICE } from './harness';

const DAY = '2026-12-02';
const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const iso = (date: string, time: string) => new Date(at(date, time)).toISOString();

/** UC-M01: scheduling showtimes of a cinema's rooms. */
describe('UC-M01 showtime scheduling (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 4 });
    const movie = await h.movie({ duration: 100 });
    const create = (startsAt: string, extra: Record<string, unknown> = {}, roomId = a.room.id) =>
      h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/showtimes`, {
        movieId: movie.id,
        roomId,
        startsAt,
        ...extra,
      });
    return { ...a, movie, create };
  }

  it('creates a showtime: end = start + 15 min ads + film + 15 min cleaning, every seat AVAILABLE at the price', async () => {
    const { create } = await setup();
    const res = await create(at(DAY, '19:00'), { audio: 'DUBBED' });
    expect(res.status).toBe(201);
    const created = bodyOf<CreatedShowtime>(res);
    expect(created.endsAt).toBe(iso(DAY, '21:10'));
    expect(created.audio).toBe('DUBBED');
    expect(created.seats).toHaveLength(8);
    expect(created.seats.every((seat) => seat.price === PRICE)).toBe(true);
    const rows = await h.ctx.db.prisma.showtimeSeat.findMany({ where: { showtimeId: created.id } });
    expect(rows).toHaveLength(8);
    expect(rows.every((row) => row.status === 'AVAILABLE' && row.bookingId === null)).toBe(true);
  });

  it('refuses an overlap that only touches the cleaning time, and suggests the nearest free start', async () => {
    const { create } = await setup();
    expect((await create(at(DAY, '19:00'))).status).toBe(201);
    const clash = await create(at(DAY, '21:05'));
    expect(clash.status).toBe(409);
    expect(errorOf(clash).code).toBe(ShowtimeErrorCode.SHOWTIME_OVERLAP);
    const details = errorOf(clash).details as { conflicts: unknown[]; suggestedStartsAt: string };
    expect(details.conflicts).toHaveLength(1);
    expect(details.suggestedStartsAt).toBe(iso(DAY, '21:10'));
    // Back to back with the cleaning time included: allowed.
    expect((await create(at(DAY, '21:10'))).status).toBe(201);
  });

  it('the preview reports the conflict and the suggestion without writing anything', async () => {
    const a = await setup();
    await a.create(at(DAY, '19:00'));
    const res = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/showtimes/preview?movieId=${a.movie.id}&roomId=${a.room.id}&startsAt=${encodeURIComponent(at(DAY, '18:00'))}`,
    );
    expect(res.status).toBe(200);
    const preview = bodyOf<ShowtimePreview>(res);
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.suggestedStartsAt).toBe(iso(DAY, '16:50'));
    expect(await h.ctx.db.prisma.showtime.count({ where: { roomId: a.room.id } })).toBe(1);
  });

  it('two rooms of the cinema can play at the same time', async () => {
    const a = await setup();
    const other = await h.addRoom(a.manager.id, a.cinema.id);
    expect((await a.create(at(DAY, '19:00'))).status).toBe(201);
    expect((await a.create(at(DAY, '19:00'), {}, other.id)).status).toBe(201);
  });

  it('ten overlapping creates at once in one room: one 201, nine 409, no 5xx', async () => {
    const { create } = await setup();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => create(at(DAY, `19:${String(i).padStart(2, '0')}`))),
    );
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(results.filter((res) => res.status === 409)).toHaveLength(9);
  });

  it('the cinema day must be within the movie release window (MC-20)', async () => {
    const a = await h.cinemaWithManager();
    const movie = await h.movie({ releaseDate: '2026-12-10', endDate: '2026-12-20' });
    const create = (date: string) =>
      h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/showtimes`, {
        movieId: movie.id,
        roomId: a.room.id,
        startsAt: at(date, '19:00'),
      });
    for (const date of ['2026-12-09', '2026-12-21']) {
      const res = await create(date);
      expect(res.status).toBe(422);
      expect(errorOf(res).code).toBe(ShowtimeErrorCode.OUTSIDE_RELEASE_WINDOW);
    }
    expect((await create('2026-12-10')).status).toBe(201);
    expect((await create('2026-12-20')).status).toBe(201);
  });

  it('a room that is not ACTIVE takes no new showtime', async () => {
    const a = await setup();
    await h.ctx.db.prisma.room.update({
      where: { id: a.room.id },
      data: { status: 'MAINTENANCE', statusReason: 'Thay máy chiếu' },
    });
    const res = await a.create(at(DAY, '19:00'));
    expect(res.status).toBe(422);
    expect(errorOf(res).code).toBe(ShowtimeErrorCode.ROOM_NOT_ACTIVE);
  });

  describe('editing (5b)', () => {
    it('moves a showtime without bookings, with an audit row', async () => {
      const a = await setup();
      const created = bodyOf<CreatedShowtime>(await a.create(at(DAY, '19:00')));
      const res = await h.as(
        a.manager.id,
        'patch',
        `/manager/cinemas/${a.cinema.id}/showtimes/${created.id}`,
        { startsAt: at(DAY, '21:00'), audio: 'ORIGINAL' },
      );
      expect(res.status).toBe(200);
      const moved = bodyOf<AdminShowtime>(res);
      expect(moved).toMatchObject({
        startsAt: iso(DAY, '21:00'),
        endsAt: iso(DAY, '23:10'),
        audio: 'ORIGINAL',
      });
      const audit = await h.ctx.db.prisma.auditLog.findFirst({
        where: { action: 'showtime.updated', entityId: created.id },
      });
      expect(audit).toMatchObject({ actorId: a.manager.id, cinemaId: a.cinema.id });
    });

    it('refuses to move or cancel a showtime with a paid booking (and changes nothing)', async () => {
      const a = await setup();
      const created = bodyOf<CreatedShowtime>(await a.create(at(DAY, '19:00')));
      const cashier = await h.staffOf(a.cinema.id);
      await h.posSale(cashier.id, created.id, [created.seats[0]!.seatId]);

      const move = await h.as(
        a.manager.id,
        'patch',
        `/manager/cinemas/${a.cinema.id}/showtimes/${created.id}`,
        { startsAt: at(DAY, '21:00') },
      );
      expect(move.status).toBe(409);
      expect(errorOf(move).code).toBe(ShowtimeErrorCode.SHOWTIME_HAS_BOOKINGS);
      const cancel = await h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/showtimes/${created.id}/cancel`,
      );
      expect(cancel.status).toBe(409);
      const row = await h.ctx.db.prisma.showtime.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.startsAt.toISOString()).toBe(iso(DAY, '19:00'));
      expect(row.status).toBe('SCHEDULED');
    });

    it('a move into another showtime is 409 with a suggestion that ignores the moved one', async () => {
      const a = await setup();
      const first = bodyOf<CreatedShowtime>(await a.create(at(DAY, '15:00')));
      await a.create(at(DAY, '19:00'));
      const res = await h.as(
        a.manager.id,
        'patch',
        `/manager/cinemas/${a.cinema.id}/showtimes/${first.id}`,
        { startsAt: at(DAY, '18:00') },
      );
      expect(res.status).toBe(409);
      const details = errorOf(res).details as { suggestedStartsAt: string; conflicts: unknown[] };
      expect(details.conflicts).toHaveLength(1);
      expect(details.suggestedStartsAt).toBe(iso(DAY, '16:50'));
    });
  });

  describe('copying a day (3a)', () => {
    async function dayWithTwo() {
      const a = await setup();
      await a.create(at(DAY, '10:30'));
      await a.create(at(DAY, '19:00'), { audio: 'DUBBED' });
      const copy = (body: Record<string, unknown>) =>
        h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/showtimes/copy`, {
          fromDate: DAY,
          ...body,
        });
      return { ...a, copy };
    }

    it('copies every showtime to each day at the same wall-clock time', async () => {
      const a = await dayWithTwo();
      const res = await a.copy({ toDates: ['2026-12-03', '2026-12-04'] });
      expect(res.status).toBe(200);
      const result = bodyOf<ScheduleCopyResult>(res);
      expect(result.created.map((c) => c.startsAt).sort()).toEqual(
        [
          iso('2026-12-03', '10:30'),
          iso('2026-12-03', '19:00'),
          iso('2026-12-04', '10:30'),
          iso('2026-12-04', '19:00'),
        ].sort(),
      );
      const copied = await h.ctx.db.prisma.showtime.findMany({
        where: { roomId: a.room.id, startsAt: { gte: new Date(at('2026-12-03', '00:00')) } },
        include: { _count: { select: { showtimeSeats: true } } },
      });
      expect(copied).toHaveLength(4);
      expect(copied.every((s) => s._count.showtimeSeats === 8)).toBe(true);
      expect(copied.filter((s) => s.audio === 'DUBBED')).toHaveLength(2);
    });

    it('a conflict on one day: 409 listing it with a suggestion, and nothing created', async () => {
      const a = await dayWithTwo();
      await a.create(at('2026-12-04', '20:00'));
      const res = await a.copy({ toDates: ['2026-12-03', '2026-12-04'] });
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe(ShowtimeErrorCode.SCHEDULE_COPY_CONFLICTS);
      const problems = (errorOf(res).details as { problems: ScheduleCopyProblem[] }).problems;
      expect(problems).toEqual([
        expect.objectContaining({
          date: '2026-12-04',
          code: ShowtimeErrorCode.SHOWTIME_OVERLAP,
          suggestedStartsAt: expect.any(String) as unknown,
        }),
      ]);
      expect(
        await h.ctx.db.prisma.showtime.count({
          where: { roomId: a.room.id, startsAt: { gte: new Date(at('2026-12-03', '00:00')) } },
        }),
      ).toBe(1);
    });

    it('dryRun reports only; skipConflicts creates the rest', async () => {
      const a = await dayWithTwo();
      await a.create(at('2026-12-04', '20:00'));
      const dry = bodyOf<ScheduleCopyResult>(
        await a.copy({ toDates: ['2026-12-03', '2026-12-04'], dryRun: true }),
      );
      expect(dry).toMatchObject({ created: [], plannedCount: 3 });
      expect(dry.problems).toHaveLength(1);
      const res = await a.copy({ toDates: ['2026-12-03', '2026-12-04'], skipConflicts: true });
      expect(res.status).toBe(200);
      expect(bodyOf<ScheduleCopyResult>(res).created).toHaveLength(3);
    });
  });

  describe('authorization', () => {
    it('a manager cannot schedule in a room of another cinema, nor through its path', async () => {
      const a = await setup();
      const b = await h.cinemaWithManager();
      const viaOwn = await h.as(b.manager.id, 'post', `/manager/cinemas/${b.cinema.id}/showtimes`, {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at(DAY, '19:00'),
      });
      expect(viaOwn.status).toBe(404);
      expect(errorOf(viaOwn).code).toBe(RoomErrorCode.ROOM_NOT_FOUND);
      const viaTheirs = await h.as(
        b.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/showtimes/copy`,
        { fromDate: DAY, toDates: ['2026-12-03'] },
      );
      expect(viaTheirs.status).toBe(404);
      expect(errorOf(viaTheirs).code).toBe(CinemaErrorCode.CINEMA_NOT_FOUND);
    });

    it('a manager cannot move another cinema’s showtime; POS staff cannot schedule', async () => {
      const a = await setup();
      const b = await h.cinemaWithManager();
      const created = bodyOf<CreatedShowtime>(await a.create(at(DAY, '19:00')));
      const res = await h.as(
        b.manager.id,
        'patch',
        `/manager/cinemas/${b.cinema.id}/showtimes/${created.id}`,
        { startsAt: at(DAY, '21:00') },
      );
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe(ShowtimeErrorCode.SHOWTIME_NOT_FOUND);
      const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
      const pos = await h.as(cashier.id, 'post', `/manager/cinemas/${a.cinema.id}/showtimes`, {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at(DAY, '22:00'),
      });
      expect(pos.status).toBe(403);
    });
  });
});

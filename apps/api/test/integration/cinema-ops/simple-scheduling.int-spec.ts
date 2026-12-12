import {
  type AdminMovie,
  type AdminShowtime,
  type BulkSchedulePlan,
  type BulkScheduleResult,
  BulkIssueCode,
  CatalogErrorCode,
  type CheckInResponse,
  type Page,
  RoomErrorCode,
  Role,
  type SchedulableMovie,
  type ScheduleCopyProblem,
  ShowtimeErrorCode,
} from '@ticketify/shared';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness } from './harness';

const DAY = '2026-12-02';
const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const iso = (date: string, time: string) => new Date(at(date, time)).toISOString();
/** `HH:mm` in Vietnam of an ISO instant. */
const vnTime = (value: string) =>
  new Date(new Date(value).getTime() + 7 * 3_600_000).toISOString().slice(11, 16);

/** Simple scheduling: the admin opens/locks movies, managers create a bulk schedule from a form. */
describe('simple scheduling: movie lock and bulk showtimes (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  const form = (movieId: string, roomIds: string[], extra: Record<string, unknown> = {}) => ({
    movieId,
    roomIds,
    fromDate: DAY,
    toDate: DAY,
    perDay: 5,
    firstStart: '09:00',
    audio: 'SUBTITLED',
    adsMinutes: 15,
    cleanupMinutes: 15,
    ...extra,
  });

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 1, cols: 4 });
    const movie = await h.movie({ duration: 120 });
    const base = `/manager/cinemas/${a.cinema.id}/showtimes`;
    const preview = (body: Record<string, unknown>) =>
      h.as(a.manager.id, 'post', `${base}/bulk/preview`, body);
    const apply = (plan: BulkSchedulePlan, body: Record<string, unknown> = {}) =>
      h.as(a.manager.id, 'post', `${base}/bulk`, {
        movieId: plan.movie.id,
        audio: 'SUBTITLED',
        adsMinutes: 15,
        cleanupMinutes: 15,
        items: plan.items.map((item) => ({ roomId: item.roomId, startsAt: item.startsAt })),
        ...body,
      });
    const count = () =>
      h.ctx.db.prisma.showtime.count({ where: { room: { cinemaId: a.cinema.id } } });
    return { ...a, movie, base, preview, apply, count };
  }

  const lock = (movieId: string, open: boolean, actor = h.ctx.admin) =>
    h.as(actor, 'patch', `/admin/movies/${movieId}/schedule`, { open });

  describe('admin lock / open', () => {
    it('only ADMIN switches it, audited; the admin list filters and searches by it', async () => {
      const a = await setup();
      expect((await lock(a.movie.id, false, a.manager.id)).status).toBe(403);

      const res = await lock(a.movie.id, false);
      expect(res.status).toBe(200);
      expect(bodyOf<AdminMovie>(res).scheduleOpen).toBe(false);
      const audit = await h.ctx.db.prisma.auditLog.findFirstOrThrow({
        where: { action: 'movie.schedule_locked', entityId: a.movie.id },
      });
      expect(audit).toMatchObject({
        actorId: h.ctx.admin,
        before: { scheduleOpen: true },
        after: { scheduleOpen: false },
      });
      // Same state again: nothing changes, no second audit row.
      await lock(a.movie.id, false);
      expect(
        await h.ctx.db.prisma.auditLog.count({
          where: { entityId: a.movie.id, entityType: 'movie' },
        }),
      ).toBe(1);

      const list = (query: string) =>
        h.as(h.ctx.admin, 'get', `/admin/movies?pageSize=50&${query}`);
      const locked = bodyOf<Page<AdminMovie>>(
        await list(`scheduleOpen=false&q=${encodeURIComponent(a.movie.title)}`),
      );
      expect(locked.items.map((m) => m.id)).toEqual([a.movie.id]);
      const open = bodyOf<Page<AdminMovie>>(
        await list(`scheduleOpen=true&q=${encodeURIComponent(a.movie.title)}`),
      );
      expect(open.items).toEqual([]);

      expect((await lock(a.movie.id, true)).status).toBe(200);
      expect(
        await h.ctx.db.prisma.auditLog.count({
          where: { action: 'movie.schedule_opened', entityId: a.movie.id },
        }),
      ).toBe(1);
    });

    it('a locked movie is not offered to managers and every create path refuses it', async () => {
      const a = await setup();
      // A showtime made while it was open, on DAY: the copy source below.
      const old = await h.showtime(a.manager.id, a.cinema.id, {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at(DAY, '19:00'),
      });
      await lock(a.movie.id, false);

      const choices = bodyOf<SchedulableMovie[]>(
        await h.as(a.manager.id, 'get', '/manager/cinemas/schedulable-movies'),
      );
      expect(choices.map((m) => m.id)).not.toContain(a.movie.id);

      const single = await h.as(a.manager.id, 'post', a.base, {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at(DAY, '10:00'),
      });
      expect(single.status).toBe(422);
      expect(errorOf(single).code).toBe(ShowtimeErrorCode.MOVIE_LOCKED);
      // The admin's own route too.
      const asAdmin = await h.as(h.ctx.admin, 'post', '/admin/showtimes', {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at(DAY, '10:00'),
      });
      expect(errorOf(asAdmin).code).toBe(ShowtimeErrorCode.MOVIE_LOCKED);

      const preview = await a.preview(form(a.movie.id, [a.room.id]));
      expect(preview.status).toBe(422);
      expect(errorOf(preview).code).toBe(ShowtimeErrorCode.MOVIE_LOCKED);
      const apply = await h.as(a.manager.id, 'post', `${a.base}/bulk`, {
        movieId: a.movie.id,
        audio: 'SUBTITLED',
        adsMinutes: 15,
        cleanupMinutes: 15,
        items: [{ roomId: a.room.id, startsAt: at('2026-12-03', '10:00') }],
      });
      expect(apply.status).toBe(422);
      expect(errorOf(apply).code).toBe(ShowtimeErrorCode.MOVIE_LOCKED);

      const copy = await h.as(a.manager.id, 'post', `${a.base}/copy`, {
        fromDate: DAY,
        toDates: ['2026-12-03'],
      });
      expect(copy.status).toBe(409);
      expect(
        (errorOf(copy).details as { problems: ScheduleCopyProblem[] }).problems.map((p) => p.code),
      ).toEqual([ShowtimeErrorCode.MOVIE_LOCKED]);
      expect(await a.count()).toBe(1);

      // The showtime made before the lock still sells at the counter and lets people in.
      const seller = await h.staffOf(a.cinema.id);
      const bookingId = await h.posSale(seller.id, old.id, [old.seats[0]!.seatId]);
      const booking = await h.ctx.db.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
      expect(booking.status).toBe('CONFIRMED');
      const checker = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
      h.clock.set(iso(DAY, '18:40'));
      const scan = await h.as(checker.id, 'post', '/tickets/check-in', {
        code: booking.code,
        showtimeId: old.id,
      });
      expect(bodyOf<CheckInResponse>(scan).batch?.map((one) => one.result)).toEqual(['OK']);
    });
  });

  describe('bulk schedule', () => {
    it('120-minute film, 15 + 15, 5 a day from 09:00: 09:00 11:30 14:00 16:30 19:00, nothing written', async () => {
      const a = await setup();
      const res = await a.preview(form(a.movie.id, [a.room.id]));
      expect(res.status).toBe(200);
      const plan = bodyOf<BulkSchedulePlan>(res);
      expect(plan.cycleMinutes).toBe(150);
      expect(plan.items.map((item) => vnTime(item.startsAt))).toEqual([
        '09:00',
        '11:30',
        '14:00',
        '16:30',
        '19:00',
      ]);
      expect(plan.items[0]).toMatchObject({
        date: DAY,
        roomId: a.room.id,
        filmStartsAt: iso(DAY, '09:15'),
        filmEndsAt: iso(DAY, '11:15'),
        endsAt: iso(DAY, '11:30'),
        issues: [],
      });
      expect(plan.errorCount + plan.warningCount).toBe(0);
      expect(await a.count()).toBe(0);
    });

    it('a span of days multiplies the day plan; saving creates them with their ads minutes', async () => {
      const a = await setup();
      const plan = bodyOf<BulkSchedulePlan>(
        await a.preview(form(a.movie.id, [a.room.id], { toDate: '2026-12-04' })),
      );
      expect(plan.items).toHaveLength(15);
      expect(new Set(plan.items.map((item) => item.date))).toEqual(
        new Set(['2026-12-02', '2026-12-03', '2026-12-04']),
      );
      const res = await a.apply(plan);
      expect(res.status).toBe(201);
      expect(bodyOf<BulkScheduleResult>(res).created).toHaveLength(15);
      const rows = await h.ctx.db.prisma.showtime.findMany({ where: { movieId: a.movie.id } });
      expect(rows).toHaveLength(15);
      expect(rows.every((row) => row.adsMinutes === 15)).toBe(true);
      expect(
        rows.every((row) => row.endsAt.getTime() - row.startsAt.getTime() === 150 * 60_000),
      ).toBe(true);
      const listed = bodyOf<AdminShowtime[]>(
        await h.as(a.manager.id, 'get', `${a.base}?date=${DAY}`),
      );
      expect(listed[0]).toMatchObject({
        startsAt: iso(DAY, '09:00'),
        adsMinutes: 15,
        filmStartsAt: iso(DAY, '09:15'),
      });
      expect(
        await h.ctx.db.prisma.auditLog.count({
          where: { action: 'showtime.bulk_created', cinemaId: a.cinema.id },
        }),
      ).toBe(1);
    });

    it('two rooms: dealt in turn, starts at least 10 minutes apart, no room overlap', async () => {
      const a = await setup();
      const second = await h.addRoom(a.manager.id, a.cinema.id, { rows: 1, cols: 4 });
      const plan = bodyOf<BulkSchedulePlan>(
        await a.preview(form(a.movie.id, [a.room.id, second.id], { perDay: 6 })),
      );
      expect(plan.items.map((item) => item.roomId)).toEqual([
        a.room.id,
        second.id,
        a.room.id,
        second.id,
        a.room.id,
        second.id,
      ]);
      const starts = plan.items
        .map((item) => new Date(item.startsAt).getTime())
        .sort((x, y) => x - y);
      starts.slice(1).forEach((t, i) => expect(t - starts[i]!).toBeGreaterThanOrEqual(10 * 60_000));
      expect(plan.errorCount + plan.warningCount).toBe(0);
      expect((await a.apply(plan)).status).toBe(201);
      expect(await a.count()).toBe(6);
    });

    it('marks overlaps, starts too close to another room and films past closing; errors block saving', async () => {
      const a = await setup();
      const second = await h.addRoom(a.manager.id, a.cinema.id, { rows: 1, cols: 4 });
      // Closing at 22:00; an existing showtime at 11:00 in the room, one at 09:05 in the other.
      await h.as(h.ctx.admin, 'patch', `/admin/cinemas/${a.cinema.id}`, {
        closingMinutes: 22 * 60,
      });
      const other = await h.movie({ duration: 90 });
      await h.showtime(a.manager.id, a.cinema.id, {
        movieId: other.id,
        roomId: a.room.id,
        startsAt: at(DAY, '11:00'),
      });
      await h.showtime(a.manager.id, a.cinema.id, {
        movieId: other.id,
        roomId: second.id,
        startsAt: at(DAY, '09:05'),
      });
      const before = await a.count();

      const plan = bodyOf<BulkSchedulePlan>(await a.preview(form(a.movie.id, [a.room.id])));
      const codes = plan.items.map((item) => item.issues.map((issue) => issue.code));
      expect(codes[0]).toEqual([BulkIssueCode.SHOWTIME_OVERLAP, BulkIssueCode.TOO_CLOSE]);
      expect(codes[1]).toEqual([BulkIssueCode.SHOWTIME_OVERLAP]);
      expect(plan.items[0]!.issues[0]!.with).toEqual([
        expect.objectContaining({ movieTitle: other.title, startsAt: iso(DAY, '11:00') }),
      ]);
      expect(codes[2]).toEqual([]);
      // 19:00 + 15 ads + 120 film = 21:15: still before 22:00.
      expect(codes[4]).toEqual([]);
      expect(plan.errorCount).toBe(2);
      expect(await a.count()).toBe(before);

      const refused = await a.apply(plan);
      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe(ShowtimeErrorCode.BULK_SCHEDULE_CONFLICTS);
      expect(await a.count()).toBe(before);

      // Past closing: one more showtime at 21:30 ends its film at 23:45.
      const late = bodyOf<BulkSchedulePlan>(
        await a.preview(form(a.movie.id, [a.room.id], { firstStart: '21:30', perDay: 1 })),
      );
      expect(late.items[0]!.issues.map((issue) => issue.code)).toEqual([
        BulkIssueCode.AFTER_CLOSING,
      ]);
      expect(late.errorCount).toBe(0);
      expect(late.warningCount).toBe(1);
    });

    it('saving twice creates the schedule once', async () => {
      const a = await setup();
      const plan = bodyOf<BulkSchedulePlan>(await a.preview(form(a.movie.id, [a.room.id])));
      const [first, second] = await Promise.all([a.apply(plan), a.apply(plan)]);
      expect([first.status, second.status].sort()).toEqual([201, 409]);
      expect(await a.count()).toBe(5);
      expect((await a.apply(plan)).status).toBe(409);
      expect(await a.count()).toBe(5);
    });

    it("a manager cannot schedule another cinema's room", async () => {
      const a = await setup();
      const b = await h.cinemaWithManager();
      const preview = await a.preview(form(a.movie.id, [b.room.id]));
      expect(preview.status).toBe(404);
      expect(errorOf(preview).code).toBe(RoomErrorCode.ROOM_NOT_FOUND);
      const apply = await h.as(a.manager.id, 'post', `${a.base}/bulk`, {
        movieId: a.movie.id,
        audio: 'SUBTITLED',
        adsMinutes: 15,
        cleanupMinutes: 15,
        items: [{ roomId: b.room.id, startsAt: at(DAY, '10:00') }],
      });
      expect(apply.status).toBe(404);
      // Nor through the other cinema's path.
      const foreign = await h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${b.cinema.id}/showtimes/bulk/preview`,
        form(a.movie.id, [b.room.id]),
      );
      expect(foreign.status).toBe(404);
      expect(await h.ctx.db.prisma.showtime.count({ where: { roomId: b.room.id } })).toBe(0);
    });

    it('rejects a movie that does not exist and a span over 14 days', async () => {
      const a = await setup();
      const missing = await a.preview(form('00000000-0000-7000-8000-000000000000', [a.room.id]));
      expect(errorOf(missing).code).toBe(CatalogErrorCode.MOVIE_NOT_FOUND);
      const long = await a.preview(form(a.movie.id, [a.room.id], { toDate: '2026-12-20' }));
      expect(long.status).toBe(400);
    });
  });

  it('an old showtime without ads minutes reads 15 for the film start and keeps its stored end', async () => {
    const a = await setup();
    const startsAt = new Date(iso(DAY, '20:00'));
    const endsAt = new Date(iso(DAY, '22:15')); // 120 film + 15 cleaning, as stored before
    const row = await h.ctx.db.prisma.showtime.create({
      data: { movieId: a.movie.id, roomId: a.room.id, startsAt, endsAt },
    });
    const listed = bodyOf<AdminShowtime[]>(
      await h.as(a.manager.id, 'get', `${a.base}?date=${DAY}`),
    );
    expect(listed.find((s) => s.id === row.id)).toMatchObject({
      adsMinutes: 15,
      filmStartsAt: iso(DAY, '20:15'),
      endsAt: endsAt.toISOString(),
    });
  });
});

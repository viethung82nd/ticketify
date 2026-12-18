import { randomUUID } from 'node:crypto';
import {
  AuthErrorCode,
  type CinemaEmployee,
  CinemaErrorCode,
  CinemaOpsErrorCode,
  Role,
  type ShiftChangeIssue,
  type StaffScope,
  type StaffShiftEntry,
  type WeekShifts,
} from '@ticketify/shared';
import request from 'supertest';
import { roomsInScope } from '../../../src/common/room-scope';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, NOW } from './harness';

/** Monday of the week after NOW (2026-12-01 is a Tuesday). */
const WEEK = '2026-12-07';

/** UC-M10: employees and shifts of a cinema, scoped to the manager's cinema. */
describe('UC-M10 employees and shifts (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  const employee = (overrides: Record<string, unknown> = {}) => ({
    email: `nv-${randomUUID().slice(0, 8)}@test.local`,
    fullName: 'Nhân Viên Bán Vé',
    role: Role.POS_STAFF,
    password: 'Mat-khau-ban-dau-1',
    ...overrides,
  });

  it('creates a POS_STAFF of the cinema who signs in with the normal login and works there', async () => {
    const a = await h.cinemaWithManager();
    const body = employee();
    const res = await h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/staff`, body);
    expect(res.status).toBe(201);
    const created = bodyOf<CinemaEmployee>(res);
    expect(created).toMatchObject({ email: body.email, role: Role.POS_STAFF, lockedAt: null });

    const login = await request(h.ctx.app.getHttpServer())
      .post('/auth/login')
      .send({ email: body.email, password: body.password });
    expect(login.status).toBe(200);
    const token = (login.body as { accessToken: string }).accessToken;
    const scope = bodyOf<StaffScope>(await h.withToken(token, 'get', '/staff/scope'));
    expect(scope.rooms.map((room) => room.id)).toEqual([a.room.id]);

    const audit = await h.ctx.db.prisma.auditLog.findFirst({
      where: { action: 'staff.created', entityId: created.id },
    });
    expect(audit).toMatchObject({ actorId: a.manager.id, cinemaId: a.cinema.id });

    const list = bodyOf<CinemaEmployee[]>(
      await h.as(a.manager.id, 'get', `/manager/cinemas/${a.cinema.id}/staff`),
    );
    expect(list.map((e) => e.id)).toEqual([created.id]);
  });

  it.each([Role.ADMIN, Role.CINEMA_MANAGER])(
    'refuses to create a %s (privilege escalation)',
    async (role) => {
      const a = await h.cinemaWithManager();
      const res = await h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/staff`,
        employee({ role }),
      );
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe(CinemaOpsErrorCode.ROLE_NOT_ALLOWED);
      expect(
        await h.ctx.db.prisma.user.count({ where: { role, fullName: 'Nhân Viên Bán Vé' } }),
      ).toBe(0);
    },
  );

  it('a cinemaId in the body is refused; the employee can only join the cinema of the path', async () => {
    const a = await h.cinemaWithManager();
    const b = await h.cinemaWithManager();
    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/staff`,
      employee({ cinemaId: b.cinema.id }),
    );
    expect(res.status).toBe(400);
    const other = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${b.cinema.id}/staff`,
      employee(),
    );
    expect(other.status).toBe(404);
    expect(errorOf(other).code).toBe(CinemaErrorCode.CINEMA_NOT_FOUND);
  });

  it('an email already used is 409 EMAIL_TAKEN', async () => {
    const a = await h.cinemaWithManager();
    const body = employee();
    await h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/staff`, body);
    const again = await h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/staff`, {
      ...body,
      email: body.email.toUpperCase(),
    });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe(AuthErrorCode.EMAIL_TAKEN);
  });

  it('changes the role between POS_STAFF and TICKET_CHECKER only, with an audit row', async () => {
    const a = await h.cinemaWithManager();
    const staff = await h.staffOf(a.cinema.id);
    const path = `/manager/cinemas/${a.cinema.id}/staff/${staff.id}`;
    const ok = await h.as(a.manager.id, 'patch', path, { role: Role.TICKET_CHECKER });
    expect(ok.status).toBe(200);
    expect(bodyOf<CinemaEmployee>(ok).role).toBe(Role.TICKET_CHECKER);
    expect(
      await h.ctx.db.prisma.auditLog.count({
        where: { action: 'user.role_changed', entityId: staff.id, cinemaId: a.cinema.id },
      }),
    ).toBe(1);
    for (const role of [Role.CINEMA_MANAGER, Role.ADMIN]) {
      const refused = await h.as(a.manager.id, 'patch', path, { role });
      expect(refused.status).toBe(403);
    }
    expect((await h.ctx.db.prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).role).toBe(
      Role.TICKET_CHECKER,
    );
  });

  it('a manager cannot see, change or lock an employee of another cinema', async () => {
    const a = await h.cinemaWithManager();
    const b = await h.cinemaWithManager();
    const theirs = await h.staffOf(b.cinema.id);
    for (const [method, suffix, body] of [
      ['patch', '', { fullName: 'X' }],
      ['post', '/lock', { reason: 'X' }],
      ['post', '/unlock', undefined],
    ] as const) {
      const res = await h.as(
        a.manager.id,
        method,
        `/manager/cinemas/${a.cinema.id}/staff/${theirs.id}${suffix}`,
        body,
      );
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe(CinemaOpsErrorCode.STAFF_NOT_FOUND);
    }
    const list = bodyOf<CinemaEmployee[]>(
      await h.as(a.manager.id, 'get', `/manager/cinemas/${a.cinema.id}/staff`),
    );
    expect(list.some((e) => e.id === theirs.id)).toBe(false);
    const user = await h.ctx.db.prisma.user.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(user.lockedAt).toBeNull();
    expect(user.fullName).not.toBe('X');
  });

  it('suspension revokes POS and check-in at once, also for tokens already issued', async () => {
    const a = await h.cinemaWithManager();
    // No till open: an open one would refuse the lock (see "locking an employee" below).
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
    const checker = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
    const cashierToken = await h.tokenFor(cashier.id);
    const checkerToken = await h.tokenFor(checker.id);
    await h.ctx.db.prisma.refreshToken.create({
      data: {
        userId: cashier.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2027-01-01'),
      },
    });

    for (const id of [cashier.id, checker.id]) {
      const res = await h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/staff/${id}/lock`,
        {
          reason: 'Nghỉ việc',
        },
      );
      expect(res.status).toBe(200);
      expect(bodyOf<CinemaEmployee>(res).lockedReason).toBe('Nghỉ việc');
    }

    const pos = await h.withToken(cashierToken, 'post', '/staff/pos/bookings').send({
      showtimeId: randomUUID(),
      seatIds: [randomUUID()],
    });
    expect(pos.status).toBe(401);
    expect(errorOf(pos).code).toBe(AuthErrorCode.ACCOUNT_LOCKED);
    const checkIn = await h.withToken(checkerToken, 'get', '/staff/scope');
    expect(checkIn.status).toBe(401);
    expect(
      await h.ctx.db.prisma.refreshToken.count({ where: { userId: cashier.id, revokedAt: null } }),
    ).toBe(0);

    const unlocked = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/staff/${checker.id}/unlock`,
    );
    expect(bodyOf<CinemaEmployee>(unlocked).lockedAt).toBeNull();
    expect((await h.withToken(checkerToken, 'get', '/staff/scope')).status).toBe(200);
  });

  describe('locking an employee and their roster', () => {
    const lock = (a: { manager: { id: string }; cinema: { id: string } }, userId: string) =>
      h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/staff/${userId}/lock`, {
        reason: 'Nghỉ việc',
      });
    /** An assignment of `userId` to the cinema's Sáng on `date` (08:00–14:00, UTC+7). */
    const morning = async (cinemaId: string, userId: string, date: string) => {
      const template = await h.ctx.db.prisma.shiftTemplate.findFirstOrThrow({
        where: { cinemaId, name: 'Sáng' },
      });
      return h.ctx.db.prisma.staffShift.create({
        data: {
          cinemaId,
          userId,
          shiftId: template.id,
          date: new Date(date),
          startAt: new Date(`${date}T01:00:00.000Z`),
          endAt: new Date(`${date}T07:00:00.000Z`),
        },
      });
    };
    const statusOf = async (id: string) =>
      h.ctx.db.prisma.staffShift.findUniqueOrThrow({ where: { id } });

    it('cancels every assignment still to come, by whoever locked, with the lock; past ones stay', async () => {
      const a = await h.cinemaWithManager();
      const s1 = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
      const past = await morning(a.cinema.id, s1.id, '2026-11-30');
      const next = await morning(a.cinema.id, s1.id, '2026-12-02');
      expect((await lock(a, s1.id)).status).toBe(200);
      expect(await statusOf(past.id)).toMatchObject({ status: 'ACTIVE', cancelledAt: null });
      expect(await statusOf(next.id)).toMatchObject({
        status: 'CANCELLED',
        cancelledById: a.manager.id,
        cancelledAt: new Date(NOW),
      });
      const audit = await h.ctx.db.prisma.auditLog.findFirstOrThrow({
        where: { action: 'user.locked', entityId: s1.id },
      });
      expect(audit.after).toMatchObject({ shiftsCancelled: 1 });
    });

    it('cancels the assignment under way when its till was handed over (none open)', async () => {
      const a = await h.cinemaWithManager();
      const s1 = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      const now = await h.rosterNow(a.cinema.id, s1.id);
      await h.ctx.db.prisma.posShift.create({
        data: {
          cinemaId: a.cinema.id,
          staffId: s1.id,
          openedAt: new Date('2026-12-01T01:30:00.000Z'),
          shiftAssignmentId: now.id,
          status: 'CLOSE_REQUESTED',
          closeRequestedAt: new Date('2026-12-01T02:30:00.000Z'),
        },
      });
      expect((await lock(a, s1.id)).status).toBe(200);
      expect((await statusOf(now.id)).status).toBe('CANCELLED');
    });

    it('refuses while a till is open, naming its counter, and changes nothing; an admin too', async () => {
      const a = await h.cinemaWithManager();
      const s1 = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      const now = await h.rosterNow(a.cinema.id, s1.id);
      const next = await morning(a.cinema.id, s1.id, '2026-12-02');
      const counter = await h.ctx.db.prisma.counter.findFirstOrThrow({
        where: { cinemaId: a.cinema.id, code: 'Q02' },
      });
      const opened = await h.as(s1.id, 'post', '/staff/pos-shifts', {
        cinemaId: a.cinema.id,
        counterId: counter.id,
        openingFloat: 0,
      });
      expect(opened.status).toBe(201);

      for (const res of [
        await lock(a, s1.id),
        await h.as(h.ctx.admin, 'post', `/admin/users/${s1.id}/lock`, { reason: 'Nghỉ việc' }),
      ]) {
        expect(res.status).toBe(409);
        expect(errorOf(res)).toMatchObject({
          code: CinemaOpsErrorCode.STAFF_TILL_OPEN,
          message:
            'Nhân viên đang mở ca quầy Q02. Hãy chốt hoặc đóng hộ ca trước khi khóa tài khoản.',
          details: { counterCode: 'Q02' },
        });
      }
      expect(
        (await h.ctx.db.prisma.user.findUniqueOrThrow({ where: { id: s1.id } })).lockedAt,
      ).toBeNull();
      expect((await statusOf(now.id)).status).toBe('ACTIVE');
      expect((await statusOf(next.id)).status).toBe('ACTIVE');

      // Handed over: the lock goes through and both assignments are cancelled.
      const till = bodyOf<{ id: string }>(opened);
      const handed = await h.as(s1.id, 'post', `/staff/pos-shifts/${till.id}/request-close`, {
        countedCash: 0,
      });
      expect(handed.status).toBe(200);
      expect((await lock(a, s1.id)).status).toBe(200);
      expect((await statusOf(now.id)).status).toBe('CANCELLED');
      expect((await statusOf(next.id)).status).toBe('CANCELLED');
    });
  });

  it('only the manager picks rooms: inside the cinema, they narrow it; none = the whole cinema', async () => {
    const a = await h.cinemaWithManager();
    const b = await h.cinemaWithManager();
    const second = await h.addRoom(a.manager.id, a.cinema.id);
    const checker = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
    const pick = (actorId: string, cinemaId: string, userId: string, roomIds: string[]) =>
      h.as(actorId, 'put', `/manager/cinemas/${cinemaId}/staff/${userId}/rooms`, { roomIds });
    const scope = async () =>
      (
        (await roomsInScope(h.ctx.db.prisma, {
          id: checker.id,
          role: Role.TICKET_CHECKER,
        })) as string[]
      ).sort();

    const ok = await pick(a.manager.id, a.cinema.id, checker.id, [a.room.id]);
    expect(bodyOf<CinemaEmployee>(ok).rooms).toEqual([{ id: a.room.id, name: a.room.name }]);
    expect(await scope()).toEqual([a.room.id]);

    const outside = await pick(a.manager.id, a.cinema.id, checker.id, [b.room.id]);
    expect(errorOf(outside)).toMatchObject({
      code: 'INVALID_ROOMS',
      details: { roomIds: [b.room.id] },
    });
    // Another cinema's employee, through either cinema: 404, nothing changes.
    expect((await pick(b.manager.id, b.cinema.id, checker.id, [])).status).toBe(404);
    expect((await pick(b.manager.id, a.cinema.id, checker.id, [])).status).toBe(404);
    // The admin assigns cinemas, not rooms.
    const admin = await h.newUser(Role.ADMIN);
    expect((await pick(admin.id, a.cinema.id, checker.id, [])).status).toBe(403);

    expect((await pick(a.manager.id, a.cinema.id, checker.id, [])).status).toBe(200);
    expect(await scope()).toEqual([a.room.id, second.id].sort());
    // A counter seller works at the whole cinema (S14): no room to pick.
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const notScoped = await pick(a.manager.id, a.cinema.id, cashier.id, [a.room.id]);
    expect(notScoped.status).toBe(422);
    expect(errorOf(notScoped).code).toBe('NOT_SCOPED_ROLE');
    const audit = await h.ctx.db.prisma.auditLog.findMany({
      where: { action: 'user.rooms_set', entityId: checker.id },
      select: { actorId: true, cinemaId: true },
    });
    expect(audit).toEqual([
      { actorId: a.manager.id, cinemaId: a.cinema.id },
      { actorId: a.manager.id, cinemaId: a.cinema.id },
    ]);
  });

  it('staff and customers cannot reach the staff management routes', async () => {
    const a = await h.cinemaWithManager();
    const staff = await h.staffOf(a.cinema.id);
    const user = await h.newUser(Role.USER);
    for (const actor of [staff.id, user.id]) {
      const res = await h.as(actor, 'post', `/manager/cinemas/${a.cinema.id}/staff`, employee());
      expect(res.status).toBe(403);
    }
  });

  describe('weekly shifts', () => {
    const path = (cinemaId: string) => `/manager/cinemas/${cinemaId}/shifts`;
    /** The cinema's templates by name (Sáng 08:00–14:00, Chiều 14:00–20:00, Tối 18:00–01:00). */
    const templates = async (cinemaId: string) =>
      Object.fromEntries(
        (await h.ctx.db.prisma.shiftTemplate.findMany({ where: { cinemaId } })).map((t) => [
          t.name,
          t.id,
        ]),
      );
    const save = (
      managerId: string,
      cinemaId: string,
      body: { weekStart?: string; add?: object[]; cancel?: object[] },
    ) =>
      h.as(managerId, 'patch', path(cinemaId), {
        weekStart: body.weekStart ?? WEEK,
        add: body.add ?? [],
        cancel: body.cancel ?? [],
      });
    const issues = (res: request.Response) =>
      (errorOf(res).details as { errors: ShiftChangeIssue[] }).errors;

    it('adds and cancels only what changed, never deletes, and the employee sees their shifts', async () => {
      const a = await h.cinemaWithManager();
      const t = await templates(a.cinema.id);
      const s1 = await h.staffOf(a.cinema.id);
      const s2 = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
      const morning = { userId: s1.id, date: WEEK, shiftId: t['Sáng'] };
      const evening = { userId: s2.id, date: '2026-12-13', shiftId: t['Tối'] };

      const first = await save(a.manager.id, a.cinema.id, { add: [morning, morning, evening] });
      expect(first.status).toBe(200);
      const week = bodyOf<WeekShifts>(first);
      expect(week.shifts.map((s) => [s.name, s.startTime, s.endTime])).toEqual([
        ['Sáng', '08:00', '14:00'],
        ['Chiều', '14:00', '20:00'],
        ['Tối', '18:00', '01:00'],
      ]);
      // Every template needs one counter staff until a manager says otherwise (min_counter_staff).
      expect(week.shifts.map((s) => s.minCounterStaff)).toEqual([1, 1, 1]);
      expect(week.now).toBe(NOW);
      // Tối on Sunday 13 ends at 01:00 on Monday 14 (UTC+7).
      expect(week.entries).toEqual([
        expect.objectContaining({ ...morning, status: 'ACTIVE', till: null }),
        expect.objectContaining({
          ...evening,
          fullName: s2.fullName,
          startAt: '2026-12-13T11:00:00.000Z',
          endAt: '2026-12-13T18:00:00.000Z',
        }),
      ]);

      // The same add again is kept as it is; a cancel marks the row, it does not delete it.
      expect((await save(a.manager.id, a.cinema.id, { add: [morning] })).status).toBe(200);
      const cancelled = await save(a.manager.id, a.cinema.id, { cancel: [morning] });
      expect(bodyOf<WeekShifts>(cancelled).entries).toEqual([expect.objectContaining(evening)]);
      const rows = await h.ctx.db.prisma.staffShift.findMany({
        where: { cinemaId: a.cinema.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.userId === s1.id)).toMatchObject({
        status: 'CANCELLED',
        cancelledById: a.manager.id,
        cancelledAt: new Date(NOW),
        createdById: a.manager.id,
      });
      // Planned again: a new ACTIVE row beside the cancelled one.
      await save(a.manager.id, a.cinema.id, { add: [morning] });
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(3);

      const mine = bodyOf<StaffShiftEntry[]>(await h.as(s2.id, 'get', '/staff/my-shifts'));
      expect(mine).toEqual([expect.objectContaining(evening)]);
      const audit = await h.ctx.db.prisma.auditLog.count({
        where: { action: 'staff.shifts_set', entityId: a.cinema.id },
      });
      expect(audit).toBe(3);
    });

    it('refuses two shifts of one employee at the same time, by the templates’ real hours, across midnight too', async () => {
      const a = await h.cinemaWithManager();
      // Overlaps only here: Sáng + Tối (13 hours) stays under the daily limit.
      await h.ctx.db.prisma.cinema.update({
        where: { id: a.cinema.id },
        data: { maxDailyShiftHours: 24 },
      });
      const t = await templates(a.cinema.id);
      const night = await h.ctx.db.prisma.shiftTemplate.create({
        data: {
          cinemaId: a.cinema.id,
          name: 'Đêm',
          startTime: new Date('1970-01-01T00:00:00Z'),
          endTime: new Date('1970-01-01T06:00:00Z'),
        },
      });
      const s1 = await h.staffOf(a.cinema.id);
      const afternoon = { userId: s1.id, date: WEEK, shiftId: t['Chiều'] };
      const evening = { userId: s1.id, date: WEEK, shiftId: t['Tối'] };

      const both = await save(a.manager.id, a.cinema.id, { add: [afternoon, evening] });
      expect(both.status).toBe(422);
      expect(errorOf(both).code).toBe(CinemaOpsErrorCode.INVALID_SHIFTS);
      expect(issues(both)).toEqual([
        expect.objectContaining({ ...afternoon, action: 'add', reason: 'OVERLAP' }),
        expect.objectContaining({ ...evening, action: 'add', reason: 'OVERLAP' }),
      ]);
      expect(issues(both)[0]!.message).toContain('trùng giờ với ca Tối (18:00–01:00 hôm sau)');
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(0);

      // Morning and afternoon only touch at 14:00: no overlap.
      const morning = { userId: s1.id, date: WEEK, shiftId: t['Sáng'] };
      expect((await save(a.manager.id, a.cinema.id, { add: [morning, evening] })).status).toBe(200);
      // Monday's Tối runs until 01:00 on Tuesday, over Tuesday's Đêm 00:00–06:00.
      const early = { userId: s1.id, date: '2026-12-08', shiftId: night.id };
      const overnight = await save(a.manager.id, a.cinema.id, { add: [early] });
      expect(issues(overnight)).toEqual([expect.objectContaining({ ...early, reason: 'OVERLAP' })]);
      expect(issues(overnight)[0]!.message).toContain('ngày 07/12');
      // Across weeks: Sunday's Tối of the week before overlaps nothing here, but the previous
      // Sunday 06/12 Tối runs into Monday 07/12 00:00–01:00, over a Đêm on the 7th.
      await save(a.manager.id, a.cinema.id, {
        weekStart: '2026-11-30',
        add: [{ userId: s1.id, date: '2026-12-06', shiftId: t['Tối'] }],
      });
      const monday = { userId: s1.id, date: WEEK, shiftId: night.id };
      expect(issues(await save(a.manager.id, a.cinema.id, { add: [monday] }))).toEqual([
        expect.objectContaining({ ...monday, reason: 'OVERLAP' }),
      ]);
      // Cancelling Tối and adding Chiều in one save is fine: cancelled shifts do not count.
      const swap = await save(a.manager.id, a.cinema.id, { add: [afternoon], cancel: [evening] });
      expect(swap.status).toBe(200);
      expect(bodyOf<WeekShifts>(swap).entries.map((e) => e.shiftId)).toEqual([
        t['Sáng'],
        t['Chiều'],
      ]);
    });

    it('refuses more than the cinema’s daily hours for one employee (12 by default), on the day a shift starts', async () => {
      const a = await h.cinemaWithManager();
      const t = await templates(a.cinema.id);
      const late = await h.ctx.db.prisma.shiftTemplate.create({
        data: {
          cinemaId: a.cinema.id,
          name: 'Khuya',
          startTime: new Date('1970-01-01T20:00:00Z'),
          endTime: new Date('1970-01-01T22:00:00Z'),
        },
      });
      const s1 = await h.staffOf(a.cinema.id);
      const on = (date: string, shiftId: string | undefined) => ({ userId: s1.id, date, shiftId });

      // Sáng + Chiều: exactly 12 hours, allowed.
      const twelve = await save(a.manager.id, a.cinema.id, {
        add: [on(WEEK, t['Sáng']), on(WEEK, t['Chiều'])],
      });
      expect(twelve.status).toBe(200);
      expect(bodyOf<WeekShifts>(twelve).maxDailyShiftHours).toBe(12);
      // Two more hours the same day: refused, one issue for the day, nothing saved.
      const fourteen = await save(a.manager.id, a.cinema.id, { add: [on(WEEK, late.id)] });
      expect(fourteen.status).toBe(422);
      expect(issues(fourteen)).toEqual([
        {
          ...on(WEEK, late.id),
          action: 'add',
          reason: 'DAILY_HOURS',
          message: `${s1.fullName} vượt quá 12 giờ làm trong ngày 07/12.`,
        },
      ]);
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(2);

      // Sáng 6 h + Tối 7 h (18:00–01:00) on the 8th: 13 hours, all of Tối counts on the 8th…
      const thirteen = await save(a.manager.id, a.cinema.id, {
        add: [on('2026-12-08', t['Sáng']), on('2026-12-08', t['Tối'])],
      });
      expect(issues(thirteen)).toEqual([
        expect.objectContaining({ reason: 'DAILY_HOURS', date: '2026-12-08' }),
      ]);
      // …and none of it on the 9th: Tối on the 8th + Sáng and Chiều on the 9th is allowed.
      const spill = await save(a.manager.id, a.cinema.id, {
        add: [
          on('2026-12-08', t['Tối']),
          on('2026-12-09', t['Sáng']),
          on('2026-12-09', t['Chiều']),
        ],
      });
      expect(spill.status).toBe(200);
      // The limit is the cinema's.
      await h.ctx.db.prisma.cinema.update({
        where: { id: a.cinema.id },
        data: { maxDailyShiftHours: 14 },
      });
      expect((await save(a.manager.id, a.cinema.id, { add: [on(WEEK, late.id)] })).status).toBe(
        200,
      );
    });

    it('refuses to change a past day or a shift that has started (cinema clock), all or nothing', async () => {
      const a = await h.cinemaWithManager();
      const t = await templates(a.cinema.id);
      const s1 = await h.staffOf(a.cinema.id);
      const thisWeek = '2026-11-30';
      // NOW is Tuesday 01/12 10:00 in Vietnam: Monday is over, Tuesday's Sáng (08:00) has started.
      const pastDay = { userId: s1.id, date: thisWeek, shiftId: t['Chiều'] };
      const started = { userId: s1.id, date: '2026-12-01', shiftId: t['Sáng'] };
      const later = { userId: s1.id, date: '2026-12-01', shiftId: t['Chiều'] };
      const res = await save(a.manager.id, a.cinema.id, {
        weekStart: thisWeek,
        add: [pastDay, started, later],
      });
      expect(res.status).toBe(422);
      expect(issues(res).map((i) => [i.date, i.reason])).toEqual([
        [thisWeek, 'STARTED'],
        ['2026-12-01', 'STARTED'],
      ]);
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(0);
      expect(
        (await save(a.manager.id, a.cinema.id, { weekStart: thisWeek, add: [later] })).status,
      ).toBe(200);

      const running = await h.rosterNow(a.cinema.id, s1.id);
      const cancel = await save(a.manager.id, a.cinema.id, {
        weekStart: thisWeek,
        cancel: [{ userId: s1.id, date: '2026-12-01', shiftId: running.shiftId }],
      });
      expect(issues(cancel)).toEqual([
        expect.objectContaining({ action: 'cancel', reason: 'STARTED' }),
      ]);
      expect(
        (await h.ctx.db.prisma.staffShift.findUniqueOrThrow({ where: { id: running.id } })).status,
      ).toBe('ACTIVE');
    });

    it('a cancelled slot can be planned again, round after round (unique among ACTIVE rows only)', async () => {
      const a = await h.cinemaWithManager();
      const t = await templates(a.cinema.id);
      const s1 = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      const slot = { userId: s1.id, date: WEEK, shiftId: t['Sáng'] };
      for (let round = 0; round < 2; round += 1) {
        expect((await save(a.manager.id, a.cinema.id, { add: [slot] })).status).toBe(200);
        expect((await save(a.manager.id, a.cinema.id, { cancel: [slot] })).status).toBe(200);
      }
      const again = await save(a.manager.id, a.cinema.id, { add: [slot] });
      expect(again.status).toBe(200);
      expect(bodyOf<WeekShifts>(again).entries).toEqual([
        expect.objectContaining({ ...slot, status: 'ACTIVE' }),
      ]);
      const rows = await h.ctx.db.prisma.staffShift.findMany({ where: { userId: s1.id } });
      expect(rows.map((row) => row.status).sort()).toEqual(['ACTIVE', 'CANCELLED', 'CANCELLED']);
      // A second ACTIVE row of the same slot is still refused by the database itself.
      const active = rows.find((row) => row.status === 'ACTIVE')!;
      await expect(
        h.ctx.db.prisma.staffShift.create({
          data: {
            cinemaId: a.cinema.id,
            userId: s1.id,
            shiftId: active.shiftId,
            date: active.date,
            startAt: active.startAt,
            endAt: active.endAt,
          },
        }),
      ).rejects.toThrow();
    });

    it('refuses an assignment a till was opened from', async () => {
      const a = await h.cinemaWithManager();
      const s1 = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      const assignment = await h.rosterNow(a.cinema.id, s1.id);
      await h.ctx.db.prisma.posShift.create({
        data: {
          cinemaId: a.cinema.id,
          staffId: s1.id,
          openedAt: new Date(NOW),
          shiftAssignmentId: assignment.id,
        },
      });
      const read = bodyOf<WeekShifts>(
        await h.as(a.manager.id, 'get', `${path(a.cinema.id)}?weekStart=2026-11-30`),
      );
      expect(read.entries).toEqual([expect.objectContaining({ id: assignment.id, till: 'OPEN' })]);
      const res = await save(a.manager.id, a.cinema.id, {
        weekStart: '2026-11-30',
        cancel: [{ userId: s1.id, date: '2026-12-01', shiftId: assignment.shiftId }],
      });
      expect(issues(res)).toEqual([expect.objectContaining({ reason: 'IN_USE' })]);
      expect(issues(res)[0]!.message).toContain('đã mở ca thu ngân');
    });

    it('refuses a day outside the week, a non-Monday, another cinema’s employee or template, a suspended employee and an inactive template', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const t = await templates(a.cinema.id);
      const tb = await templates(b.cinema.id);
      const mine = await h.staffOf(a.cinema.id);
      const theirs = await h.staffOf(b.cinema.id);
      const locked = await h.staffOf(a.cinema.id);
      await h.ctx.db.prisma.user.update({
        where: { id: locked.id },
        data: { lockedAt: new Date(NOW), lockedReason: 'x' },
      });
      await h.ctx.db.prisma.shiftTemplate.update({
        where: { id: t['Chiều'] },
        data: { isActive: false },
      });

      const res = await save(a.manager.id, a.cinema.id, {
        add: [
          { userId: mine.id, date: '2026-12-14', shiftId: t['Sáng'] },
          { userId: theirs.id, date: WEEK, shiftId: t['Sáng'] },
          { userId: locked.id, date: WEEK, shiftId: t['Sáng'] },
          { userId: mine.id, date: WEEK, shiftId: t['Chiều'] },
          { userId: mine.id, date: WEEK, shiftId: tb['Sáng'] },
          { userId: mine.id, date: '2026-12-09', shiftId: t['Sáng'] },
        ],
      });
      expect(res.status).toBe(422);
      expect(issues(res).map((i) => i.reason)).toEqual([
        'OUTSIDE_WEEK',
        'NOT_ASSIGNABLE',
        'NOT_ASSIGNABLE',
        'SHIFT_UNAVAILABLE',
        'SHIFT_UNAVAILABLE',
      ]);
      expect(issues(res)[2]!.message).toContain('đang bị khóa');
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(0);
      // The inactive template is not offered any more.
      const week = bodyOf<WeekShifts>(await h.as(a.manager.id, 'get', path(a.cinema.id)));
      expect(week.shifts.map((s) => s.name)).toEqual(['Sáng', 'Tối']);

      const tuesday = await save(a.manager.id, a.cinema.id, { weekStart: '2026-12-08' });
      expect(tuesday.status).toBe(400);
    });

    it('only the cinema’s manager saves the roster; an admin reads it', async () => {
      const a = await h.cinemaWithManager();
      const admin = await h.newUser(Role.ADMIN);
      expect((await save(admin.id, a.cinema.id, {})).status).toBe(403);
      expect((await h.as(admin.id, 'get', path(a.cinema.id))).status).toBe(200);
    });

    it('the database refuses an assignment at a cinema the employee does not work for', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const staff = await h.staffOf(a.cinema.id);
      const tb = await templates(b.cinema.id);
      await expect(
        h.ctx.db.prisma.staffShift.create({
          data: {
            cinemaId: b.cinema.id,
            userId: staff.id,
            shiftId: tb['Sáng']!,
            date: new Date('2026-12-07'),
            startAt: new Date('2026-12-07T01:00:00Z'),
            endAt: new Date('2026-12-07T07:00:00Z'),
          },
        }),
      ).rejects.toThrow();
    });
  });
});

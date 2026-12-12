import { randomUUID } from 'node:crypto';
import {
  AuthErrorCode,
  type CinemaEmployee,
  CinemaErrorCode,
  CinemaOpsErrorCode,
  Role,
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
    const cashier = await h.staffOf(a.cinema.id);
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
    it('plans a week, replaces it as a whole, and the employee sees their shifts', async () => {
      const a = await h.cinemaWithManager();
      const s1 = await h.staffOf(a.cinema.id);
      const s2 = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
      const path = `/manager/cinemas/${a.cinema.id}/shifts`;
      const first = await h.as(a.manager.id, 'put', path, {
        weekStart: WEEK,
        entries: [
          { userId: s1.id, date: WEEK, slot: 'MORNING' },
          { userId: s1.id, date: WEEK, slot: 'MORNING' },
          { userId: s2.id, date: '2026-12-13', slot: 'EVENING' },
        ],
      });
      expect(first.status).toBe(200);
      expect(bodyOf<WeekShifts>(first).entries).toHaveLength(2);

      const second = await h.as(a.manager.id, 'put', path, {
        weekStart: WEEK,
        entries: [{ userId: s2.id, date: '2026-12-08', slot: 'AFTERNOON' }],
      });
      expect(bodyOf<WeekShifts>(second).entries).toEqual([
        { userId: s2.id, date: '2026-12-08', slot: 'AFTERNOON', fullName: s2.fullName },
      ]);
      const read = bodyOf<WeekShifts>(await h.as(a.manager.id, 'get', `${path}?weekStart=${WEEK}`));
      expect(read.entries).toHaveLength(1);

      const mine = bodyOf<StaffShiftEntry[]>(await h.as(s2.id, 'get', '/staff/my-shifts'));
      expect(mine).toEqual([expect.objectContaining({ date: '2026-12-08', slot: 'AFTERNOON' })]);
    });

    it('refuses a day outside the week, a non-Monday, another cinema’s employee and a suspended one', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const mine = await h.staffOf(a.cinema.id);
      const theirs = await h.staffOf(b.cinema.id);
      const locked = await h.staffOf(a.cinema.id);
      await h.ctx.db.prisma.user.update({
        where: { id: locked.id },
        data: { lockedAt: new Date(NOW), lockedReason: 'x' },
      });
      const path = `/manager/cinemas/${a.cinema.id}/shifts`;

      const outside = await h.as(a.manager.id, 'put', path, {
        weekStart: WEEK,
        entries: [{ userId: mine.id, date: '2026-12-14', slot: 'MORNING' }],
      });
      expect(outside.status).toBe(422);
      expect(errorOf(outside).code).toBe(CinemaOpsErrorCode.INVALID_SHIFTS);

      const tuesday = await h.as(a.manager.id, 'put', path, {
        weekStart: '2026-12-08',
        entries: [],
      });
      expect(tuesday.status).toBe(400);

      for (const userId of [theirs.id, locked.id]) {
        const res = await h.as(a.manager.id, 'put', path, {
          weekStart: WEEK,
          entries: [{ userId, date: WEEK, slot: 'MORNING' }],
        });
        expect(res.status).toBe(422);
      }
      expect(await h.ctx.db.prisma.staffShift.count({ where: { cinemaId: a.cinema.id } })).toBe(0);
    });

    it('the database refuses a shift at a cinema the employee does not work for', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const staff = await h.staffOf(a.cinema.id);
      await expect(
        h.ctx.db.prisma.staffShift.create({
          data: {
            cinemaId: b.cinema.id,
            userId: staff.id,
            date: new Date('2026-12-07'),
            slot: 'MORNING',
          },
        }),
      ).rejects.toThrow();
    });
  });
});

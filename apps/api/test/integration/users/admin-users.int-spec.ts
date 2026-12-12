import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type AdminUser, type CheckInResponse, type Page, Role } from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { PasswordHasher } from '../../../src/modules/auth/password/password-hasher';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { RefreshTokenService } from '../../../src/modules/auth/tokens/refresh-token.service';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-05T12:20:00.000Z';
const PASSWORD = 'mat-khau-123';

/** Users, roles, room scopes and account locks (UC-A08). */
describe('Admin users, room scopes and locks (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
  let passwordHash: string;
  let adminId: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(process.env, appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }));
    fixtures = createFixtures(db.prisma);
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    passwordHash = await new PasswordHasher().hash(PASSWORD);
    adminId = (await newUser(Role.ADMIN)).id;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    await redis.client.flushdb();
  });

  function newUser(role: Role = Role.USER) {
    return db.prisma.user.create({
      data: { email: `u-${randomUUID()}@test.local`, passwordHash, fullName: 'Người dùng', role },
    });
  }
  const http = () => request(app.getHttpServer());
  const tokenFor = async (id: string) => {
    const user = await db.prisma.user.findUniqueOrThrow({ where: { id } });
    return app.get(AccessTokenIssuer).issue({ id, role: user.role }).token;
  };
  const as = async (
    actorId: string,
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    body?: object,
  ) => {
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${await tokenFor(actorId)}`);
    return body === undefined ? req : req.send(body);
  };
  const auditOf = (entityId: string) =>
    db.prisma.auditLog.findMany({
      where: { entityId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, actorId: true, before: true, after: true },
    });

  it('only ADMIN and CINEMA_MANAGER reach /admin/users; search by email, name or phone', async () => {
    for (const role of [Role.USER, Role.STAFF, Role.POS_STAFF, Role.TICKET_CHECKER]) {
      const user = await newUser(role);
      expect((await as(user.id, 'get', '/admin/users')).status).toBe(403);
    }
    const target = await db.prisma.user.create({
      data: {
        email: `tim-kiem-${randomUUID()}@test.local`,
        passwordHash,
        fullName: 'Trần Văn Tìm',
        phone: '0909123456',
      },
    });
    for (const q of ['TIM-KIEM', 'văn tìm', '0909123']) {
      const res = await as(adminId, 'get', `/admin/users?q=${encodeURIComponent(q)}`);
      expect(bodyOf<Page<AdminUser>>(res).items.map((u) => u.id)).toContain(target.id);
    }
  });

  it('type, status and cinema filters; cinemas, tier, points and tickets in the view', async () => {
    const cinema = await fixtures.cinema();
    const manager = await newUser(Role.CINEMA_MANAGER);
    await db.prisma.cinemaManager.create({ data: { cinemaId: cinema.id, userId: manager.id } });
    const pos = await newUser(Role.POS_STAFF);
    await db.prisma.cinemaStaff.create({ data: { userId: pos.id, cinemaId: cinema.id } });
    const loose = await newUser(Role.TICKET_CHECKER);
    const customer = await newUser();
    await db.prisma.user.update({
      where: { id: customer.id },
      data: { lockedAt: clock.now(), lockedReason: 'x', tier: 'VIP', pointsBalance: 120 },
    });
    const room = await fixtures.room(cinema.id);
    const [movie, seat] = await Promise.all([fixtures.movie(), fixtures.seat(room.id, 1)]);
    const showtime = await fixtures.showtime({
      movieId: movie.id,
      roomId: room.id,
      startsAt: '2026-11-06T12:00:00.000Z',
      endsAt: '2026-11-06T14:00:00.000Z',
    });
    const booking = await fixtures.booking(customer.id, showtime.id);
    await db.prisma.booking.update({ where: { id: booking.id }, data: { status: 'CONFIRMED' } });
    await db.prisma.showtimeSeat.create({
      data: {
        showtimeId: showtime.id,
        seatId: seat.id,
        status: 'SOLD',
        bookingId: booking.id,
        price: 90_000,
      },
    });
    await db.prisma.ticket.create({
      data: {
        bookingId: booking.id,
        showtimeId: showtime.id,
        seatId: seat.id,
        code: 'TCOUNT000001',
      },
    });
    const ids = async (query: string) =>
      bodyOf<Page<AdminUser>>(await as(adminId, 'get', `/admin/users?pageSize=100&${query}`)).items;

    const byCinema = await ids(`type=staff&cinemaId=${cinema.id}`);
    expect(byCinema.map((u) => u.id).sort()).toEqual([manager.id, pos.id].sort());
    for (const user of byCinema)
      expect(user.cinemas).toEqual([{ id: cinema.id, name: cinema.name }]);
    const staff = (await ids('type=staff')).map((u) => u.id);
    expect(staff).toEqual(expect.arrayContaining([adminId, loose.id]));
    expect(staff).not.toContain(customer.id);
    const locked = await ids('type=customer&status=locked');
    expect(locked.find((u) => u.id === customer.id)).toMatchObject({
      tier: 'VIP',
      pointsBalance: 120,
      ticketCount: 1,
      cinemas: [],
    });
    expect((await ids('type=customer&status=active')).map((u) => u.id)).not.toContain(customer.id);
  });

  it('a manager sees and changes only POS_STAFF / TICKET_CHECKER of their cinema (403 otherwise)', async () => {
    const [mine, other] = [await fixtures.cinema(), await fixtures.cinema()];
    const manager = await newUser(Role.CINEMA_MANAGER);
    await db.prisma.cinemaManager.create({ data: { cinemaId: mine.id, userId: manager.id } });
    const employee = async (role: Role, cinemaId: string | null) => {
      const user = await newUser(role);
      if (cinemaId) await db.prisma.cinemaStaff.create({ data: { userId: user.id, cinemaId } });
      return user;
    };
    const own = await employee(Role.POS_STAFF, mine.id);
    const foreign = await employee(Role.TICKET_CHECKER, other.id);
    const loose = await employee(Role.TICKET_CHECKER, null);

    const listed = async (query: string) =>
      bodyOf<Page<AdminUser>>(
        await as(manager.id, 'get', `/admin/users?pageSize=100${query}`),
      ).items.map((u) => u.id);
    expect(await listed('')).toEqual([own.id]);
    expect(await listed('&type=customer')).toEqual([]);
    expect(await listed(`&cinemaId=${other.id}`)).toEqual([]);

    const role = (id: string, next: Role) =>
      as(manager.id, 'patch', `/admin/users/${id}/role`, { role: next });
    expect(bodyOf<AdminUser>(await role(own.id, Role.TICKET_CHECKER)).role).toBe(
      Role.TICKET_CHECKER,
    );
    const promote = await role(own.id, Role.CINEMA_MANAGER);
    expect([promote.status, errorOf(promote).code]).toEqual([403, 'ROLE_NOT_ALLOWED']);
    for (const id of [foreign.id, loose.id, adminId, manager.id, randomUUID()]) {
      const res = await role(id, Role.POS_STAFF);
      expect([res.status, errorOf(res).code]).toEqual([403, 'USER_OUT_OF_SCOPE']);
      const lock = await as(manager.id, 'post', `/admin/users/${id}/lock`, { reason: 'x' });
      expect(lock.status).toBe(403);
    }
    expect(
      (await as(manager.id, 'post', `/admin/users/${own.id}/lock`, { reason: 'x' })).status,
    ).toBe(201);
    const assign = await as(manager.id, 'put', `/admin/users/${loose.id}/cinema`, {
      cinemaId: mine.id,
    });
    expect(assign.status).toBe(403);
  });

  it('cinema assignment: once, and it drops room picks of other cinemas', async () => {
    const [cinema, other] = [await fixtures.cinema(), await fixtures.cinema()];
    const [inside, outside] = [await fixtures.room(cinema.id), await fixtures.room(other.id)];
    const checker = await newUser(Role.TICKET_CHECKER);
    // Picks an admin made before cinemas existed (the admin no longer picks rooms).
    await db.prisma.staffRoomScope.createMany({
      data: [inside.id, outside.id].map((roomId) => ({ userId: checker.id, roomId })),
    });
    const set = (id: string, cinemaId: string) =>
      as(adminId, 'put', `/admin/users/${id}/cinema`, { cinemaId });

    expect(bodyOf<AdminUser>(await set(checker.id, cinema.id))).toMatchObject({
      cinemas: [{ id: cinema.id, name: cinema.name }],
      rooms: [{ id: inside.id, name: inside.name }],
    });
    expect((await set(checker.id, cinema.id)).status).toBe(200);
    expect(errorOf(await set(checker.id, other.id)).code).toBe('STAFF_HAS_CINEMA');
    expect(errorOf(await set(adminId, cinema.id)).code).toBe('NOT_SCOPED_ROLE');
    expect(errorOf(await set((await newUser(Role.POS_STAFF)).id, randomUUID())).code).toBe(
      'CINEMA_NOT_FOUND',
    );
    expect((await auditOf(checker.id)).map((row) => row.action)).toEqual(['staff.updated']);
    // Rooms are the cinema manager's call (PUT /manager/cinemas/:id/staff/:userId/rooms).
    const rooms = await as(adminId, 'put', `/admin/users/${checker.id}/rooms`, { roomIds: [] });
    expect(rooms.status).toBe(404);
  });

  it('role changes are audited; an admin cannot change their own role', async () => {
    const user = await newUser();
    const res = await as(adminId, 'patch', `/admin/users/${user.id}/role`, {
      role: Role.TICKET_CHECKER,
    });
    expect(bodyOf<AdminUser>(res).role).toBe(Role.TICKET_CHECKER);
    expect(await auditOf(user.id)).toEqual([
      {
        action: 'user.role_changed',
        actorId: adminId,
        before: { role: 'USER' },
        after: { role: 'TICKET_CHECKER' },
      },
    ]);
    const self = await as(adminId, 'patch', `/admin/users/${adminId}/role`, { role: Role.USER });
    expect(errorOf(self).code).toBe('CANNOT_CHANGE_SELF');
    expect(
      errorOf(await as(adminId, 'patch', `/admin/users/${randomUUID()}/role`, { role: Role.USER }))
        .code,
    ).toBe('USER_NOT_FOUND');
  });

  it('a role without a room scope drops the rooms', async () => {
    const [room1, room2] = [await fixtures.room(), await fixtures.room()];
    const checker = await newUser(Role.TICKET_CHECKER);
    await db.prisma.staffRoomScope.createMany({
      data: [room1.id, room2.id].map((roomId) => ({ userId: checker.id, roomId })),
    });
    await as(adminId, 'patch', `/admin/users/${checker.id}/role`, { role: Role.USER });
    expect(await db.prisma.staffRoomScope.count({ where: { userId: checker.id } })).toBe(0);
  });

  it('a scoped checker scans only in their rooms (403 ROOM_OUT_OF_SCOPE); STAFF and ADMIN anywhere', async () => {
    const [mine, other] = [await fixtures.room(), await fixtures.room()];
    // Each ticket gets its own seat number and its own 3-hour slot in the room.
    let n = 0;
    const ticketIn = async (roomId: string) => {
      n += 1;
      const startsAt = new Date(clock.now().getTime() + n * 3 * 3_600_000);
      const [user, movie] = await Promise.all([fixtures.user(), fixtures.movie()]);
      const seat = await fixtures.seat(roomId, n);
      const showtime = await fixtures.showtime({
        movieId: movie.id,
        roomId,
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 2 * 3_600_000).toISOString(),
      });
      const booking = await fixtures.booking(user.id, showtime.id);
      await db.prisma.booking.update({
        where: { id: booking.id },
        data: { status: 'CONFIRMED', confirmedAt: clock.now() },
      });
      await db.prisma.showtimeSeat.create({
        data: {
          showtimeId: showtime.id,
          seatId: seat.id,
          status: 'SOLD',
          bookingId: booking.id,
          price: 90_000,
        },
      });
      const ticket = await db.prisma.ticket.create({
        data: {
          bookingId: booking.id,
          showtimeId: showtime.id,
          seatId: seat.id,
          code: randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
        },
      });
      // Doors open 25 minutes before the start: scan right at it (TOO_EARLY before).
      clock.set(startsAt);
      return ticket.code;
    };
    const checker = await newUser(Role.TICKET_CHECKER);
    await db.prisma.staffRoomScope.create({ data: { userId: checker.id, roomId: mine.id } });
    const scan = async (actorId: string, code: string) =>
      as(actorId, 'post', '/tickets/check-in', { code });

    const outside = await scan(checker.id, await ticketIn(other.id));
    expect(outside.status).toBe(403);
    expect(errorOf(outside).code).toBe('ROOM_OUT_OF_SCOPE');
    expect(bodyOf<CheckInResponse>(await scan(checker.id, await ticketIn(mine.id))).result).toBe(
      'OK',
    );

    const noScope = await newUser(Role.TICKET_CHECKER);
    expect((await scan(noScope.id, await ticketIn(mine.id))).status).toBe(403);
    const staff = await newUser(Role.STAFF);
    expect(bodyOf<CheckInResponse>(await scan(staff.id, await ticketIn(other.id))).result).toBe(
      'OK',
    );
    expect(bodyOf<CheckInResponse>(await scan(adminId, await ticketIn(other.id))).result).toBe(
      'OK',
    );
    // POS staff cannot check in at all.
    const pos = await newUser(Role.POS_STAFF);
    await db.prisma.staffRoomScope.create({ data: { userId: pos.id, roomId: mine.id } });
    expect((await scan(pos.id, await ticketIn(mine.id))).status).toBe(403);
  });

  it('a locked account: login 403 ACCOUNT_LOCKED, sessions revoked, refresh 401; unlock restores', async () => {
    const user = await newUser();
    const sessions = app.get(RefreshTokenService);
    const before = await sessions.issue(user.id);
    expect(
      errorOf(await as(adminId, 'post', `/admin/users/${adminId}/lock`, { reason: 'x' })).code,
    ).toBe('CANNOT_CHANGE_SELF');
    const locked = await as(adminId, 'post', `/admin/users/${user.id}/lock`, {
      reason: ' Gian lận ',
    });
    expect(bodyOf<AdminUser>(locked)).toMatchObject({ lockedReason: 'Gian lận', lockedAt: NOW });

    const login = () => http().post('/auth/login').send({ email: user.email, password: PASSWORD });
    const refused = await login();
    expect(refused.status).toBe(403);
    expect(errorOf(refused).code).toBe('ACCOUNT_LOCKED');
    const wrong = await http()
      .post('/auth/login')
      .send({ email: user.email, password: 'sai-mat-khau' });
    expect(errorOf(wrong).code).toBe('INVALID_CREDENTIALS');

    const refresh = (token: string) =>
      http().post('/auth/refresh').set('Cookie', `refresh_token=${token}`);
    expect(errorOf(await refresh(before.token)).code).toBe('REFRESH_TOKEN_INVALID');
    const sneaked = await sessions.issue(user.id);
    const res = await refresh(sneaked.token);
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('ACCOUNT_LOCKED');

    await as(adminId, 'post', `/admin/users/${user.id}/unlock`);
    expect((await login()).status).toBe(200);
    expect((await auditOf(user.id)).map((row) => row.action)).toEqual([
      'user.locked',
      'user.unlocked',
    ]);
  });

  it('two admins demoting each other at once: one wins, the other gets 409 LAST_ADMIN', async () => {
    const a = await newUser(Role.ADMIN);
    const b = await newUser(Role.ADMIN);
    // Every other admin is locked, so a and b are the only active ones.
    await db.prisma.user.updateMany({
      where: { role: Role.ADMIN, id: { notIn: [a.id, b.id] } },
      data: { lockedAt: clock.now(), lockedReason: 'test' },
    });
    const [ra, rb] = await Promise.all([
      as(a.id, 'patch', `/admin/users/${b.id}/role`, { role: Role.USER }),
      as(b.id, 'patch', `/admin/users/${a.id}/role`, { role: Role.USER }),
    ]);
    // The loser is refused either way: 409 LAST_ADMIN when both got past the session check, or 403
    // when the winner's demotion committed first and the session check saw the loser's new role.
    const loser = ra.status === 200 ? rb : ra;
    expect([ra.status, rb.status]).toContain(200);
    expect([403, 409]).toContain(loser.status);
    if (loser.status === 409) expect(errorOf(loser).code).toBe('LAST_ADMIN');
    expect(await db.prisma.user.count({ where: { role: Role.ADMIN, lockedAt: null } })).toBe(1);
  });
});

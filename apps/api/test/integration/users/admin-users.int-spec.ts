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

  it('only ADMIN reaches /admin/users; search by email, name or phone', async () => {
    for (const role of [
      Role.USER,
      Role.STAFF,
      Role.CINEMA_MANAGER,
      Role.POS_STAFF,
      Role.TICKET_CHECKER,
    ]) {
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

  it('room scopes: scoped roles only, known rooms only; dropping the role drops the rooms', async () => {
    const [room1, room2] = [await fixtures.room(), await fixtures.room()];
    const plain = await newUser();
    expect(
      errorOf(await as(adminId, 'put', `/admin/users/${plain.id}/rooms`, { roomIds: [room1.id] }))
        .code,
    ).toBe('NOT_SCOPED_ROLE');
    const checker = await newUser(Role.TICKET_CHECKER);
    const unknown = randomUUID();
    const bad = await as(adminId, 'put', `/admin/users/${checker.id}/rooms`, {
      roomIds: [room1.id, unknown],
    });
    expect(errorOf(bad)).toMatchObject({ code: 'INVALID_ROOMS', details: { roomIds: [unknown] } });
    const ok = await as(adminId, 'put', `/admin/users/${checker.id}/rooms`, {
      roomIds: [room1.id, room2.id],
    });
    expect(
      bodyOf<AdminUser>(ok)
        .rooms.map((r) => r.id)
        .sort(),
    ).toEqual([room1.id, room2.id].sort());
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
      return ticket.code;
    };
    const checker = await newUser(Role.TICKET_CHECKER);
    await as(adminId, 'put', `/admin/users/${checker.id}/rooms`, { roomIds: [mine.id] });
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
    await as(adminId, 'put', `/admin/users/${pos.id}/rooms`, { roomIds: [mine.id] });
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
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    expect(errorOf(ra.status === 409 ? ra : rb).code).toBe('LAST_ADMIN');
    expect(await db.prisma.user.count({ where: { role: Role.ADMIN, lockedAt: null } })).toBe(1);
  });
});

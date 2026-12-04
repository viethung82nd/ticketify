import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type AdminShowtime, Role, type StaffScope } from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

// 12:20 in Hanoi on 05/11: showtimes below start later the same cinema day.
const NOW = '2026-11-05T05:20:00.000Z';

/** The staff area frame (docs/STAFF_PLAN.md M1): who gets in, and which rooms they see. */
describe('Staff area scope (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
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
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  const newUser = (role: Role, roomIds: string[] = []) =>
    db.prisma.user.create({
      data: {
        email: `s-${randomUUID()}@test.local`,
        passwordHash: 'x',
        fullName: 'Nhân viên',
        role,
        roomScopes: { create: roomIds.map((roomId) => ({ roomId })) },
      },
    });
  const get = (user: { id: string; role: Role }, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${app.get(AccessTokenIssuer).issue(user).token}`);
  const showtimeIn = async (roomId: string, hour: number, status?: 'CANCELLED') => {
    const movie = await fixtures.movie();
    const startsAt = new Date(`2026-11-05T${String(hour).padStart(2, '0')}:00:00.000Z`);
    return fixtures.showtime({
      movieId: movie.id,
      roomId,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * 3_600_000).toISOString(),
      status,
    });
  };

  it('only roles of the staff area get in', async () => {
    for (const role of [Role.USER]) {
      expect((await get(await newUser(role), '/staff/scope')).status).toBe(403);
    }
    for (const role of [
      Role.ADMIN,
      Role.STAFF,
      Role.CINEMA_MANAGER,
      Role.POS_STAFF,
      Role.TICKET_CHECKER,
    ]) {
      expect((await get(await newUser(role), '/staff/scope')).status).toBe(200);
    }
  });

  it('a scoped role sees its rooms and their scheduled showtimes; ADMIN sees every room', async () => {
    const [mine, other] = [await fixtures.room(), await fixtures.room()];
    const [kept, cancelled, elsewhere] = [
      await showtimeIn(mine.id, 8),
      await showtimeIn(mine.id, 11, 'CANCELLED'),
      await showtimeIn(other.id, 8),
    ];
    const seller = await newUser(Role.POS_STAFF, [mine.id]);

    const scope = bodyOf<StaffScope>(await get(seller, '/staff/scope'));
    expect(scope).toEqual({ allRooms: false, rooms: [{ id: mine.id, name: mine.name }] });
    const ids = bodyOf<AdminShowtime[]>(await get(seller, '/staff/showtimes?date=2026-11-05')).map(
      (showtime) => showtime.id,
    );
    expect(ids).toEqual([kept.id]);
    expect(ids).not.toContain(cancelled.id);

    const admin = await newUser(Role.ADMIN);
    expect(bodyOf<StaffScope>(await get(admin, '/staff/scope')).allRooms).toBe(true);
    const all = bodyOf<AdminShowtime[]>(await get(admin, '/staff/showtimes?date=2026-11-05'));
    expect(all.map((showtime) => showtime.id)).toEqual(
      expect.arrayContaining([kept.id, elsewhere.id]),
    );
  });
});

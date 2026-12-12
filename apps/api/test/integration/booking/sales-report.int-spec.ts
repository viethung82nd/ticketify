import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminRoom,
  type CreatedShowtime,
  DayType,
  Role,
  type SalesReport,
  SeatType,
} from '@ticketify/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

/** Before the showtimes, so the admin API accepts them. */
const NOW = '2026-11-01T01:00:00.000Z';
const vn = (date: string, time: string): string => `${date}T${time}:00+07:00`;

/** The sales report and its exports (UC-A10), on bookings written straight to the database. */
describe('Sales report and exports (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let adminId: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(process.env, appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }));
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    adminId = (
      await db.prisma.user.create({
        data: {
          email: `admin-${randomUUID()}@test.local`,
          passwordHash: 'not-a-real-hash',
          fullName: 'Quản lý',
          role: Role.ADMIN,
        },
      })
    ).id;
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: 90_000 })),
      ),
    });
    await seed();
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  const http = () => request(app.getHttpServer());
  const token = () => app.get(AccessTokenIssuer).issue({ id: adminId, role: Role.ADMIN }).token;
  const get = (path: string) => http().get(path).set('Authorization', `Bearer ${token()}`);
  const report = async (query: string) => {
    const res = await get(`/admin/reports/sales?${query}`);
    expect(res.status).toBe(200);
    return bodyOf<SalesReport>(res);
  };

  // ─── Data: two movies, a 2D and an IMAX room, sales on 01/11 and 03/11 (cinema days) ───

  const ids = { movieA: '', movieB: '', room2d: '', roomImax: '' };
  let userId = '';

  async function showtime(movieId: string, roomId: string, startsAt: string) {
    const created = await http()
      .post('/admin/showtimes')
      .set('Authorization', `Bearer ${token()}`)
      .send({ movieId, roomId, startsAt });
    expect(created.status).toBe(201);
    const { id } = bodyOf<CreatedShowtime>(created);
    const seats = await db.prisma.showtimeSeat.findMany({
      where: { showtimeId: id },
      select: { seatId: true },
    });
    return { id, seatIds: seats.map((seat) => seat.seatId) };
  }

  async function room(name: string, format: 'F2D' | 'IMAX') {
    const res = await http()
      .post('/admin/rooms')
      .set('Authorization', `Bearer ${token()}`)
      .send({ name, rows: 1, cols: 10 });
    expect(res.status).toBe(201);
    const { id } = bodyOf<AdminRoom>(res);
    await db.prisma.room.update({ where: { id }, data: { format } });
    return id;
  }

  /** One booking, its seats, combos and payment, as the payment flow would have left them. */
  async function sale(input: {
    showtime: { id: string; seatIds: string[] };
    seats: number;
    seatPrice: number;
    combo?: { id: string; unitPrice: number; quantity: number };
    discount?: number;
    status?: 'CONFIRMED' | 'EXPIRED' | 'NEEDS_REVIEW';
    channel?: 'WEB' | 'POS';
    confirmedAt: string;
    secondPayment?: 'REFUND_REQUIRED' | 'REFUNDED';
  }) {
    const seatIds = input.showtime.seatIds.splice(0, input.seats);
    const comboTotal = input.combo ? input.combo.unitPrice * input.combo.quantity : 0;
    const subtotal = input.seats * input.seatPrice + comboTotal;
    const discount = input.discount ?? 0;
    const status = input.status ?? 'CONFIRMED';
    const at = new Date(input.confirmedAt);
    const booking = await db.prisma.booking.create({
      data: {
        code: `S${randomUUID().slice(0, 9).toUpperCase()}`,
        userId,
        showtimeId: input.showtime.id,
        status,
        channel: input.channel ?? 'WEB',
        subtotal,
        discount,
        total: subtotal - discount,
        expiresAt: at,
        holdUntil: at,
        confirmedAt: status === 'EXPIRED' ? null : at,
        idempotencyKey: randomUUID(),
        requestHash: 'hash',
        createdAt: at,
      },
    });
    await db.prisma.bookingSeat.createMany({
      data: seatIds.map((seatId) => ({
        bookingId: booking.id,
        showtimeId: input.showtime.id,
        seatId,
        price: input.seatPrice,
      })),
    });
    if (status === 'CONFIRMED') {
      await db.prisma.showtimeSeat.updateMany({
        where: { showtimeId: input.showtime.id, seatId: { in: seatIds } },
        data: { status: 'SOLD', bookingId: booking.id },
      });
    }
    if (input.combo) {
      await db.prisma.bookingCombo.create({
        data: {
          bookingId: booking.id,
          comboId: input.combo.id,
          comboName: 'Bắp nước',
          unitPrice: input.combo.unitPrice,
          quantity: input.combo.quantity,
        },
      });
    }
    if (status !== 'EXPIRED') {
      await db.prisma.payment.create({
        data: {
          bookingId: booking.id,
          provider: 'VNPAY',
          txnRef: `T${randomUUID().slice(0, 12)}`,
          amount: subtotal - discount,
          status: 'SUCCESS',
          processedAt: at,
        },
      });
    }
    if (input.secondPayment) {
      await db.prisma.payment.create({
        data: {
          bookingId: booking.id,
          provider: 'VNPAY',
          txnRef: `T${randomUUID().slice(0, 12)}`,
          amount: subtotal - discount,
          status: input.secondPayment,
          processedAt: at,
        },
      });
    }
    return booking;
  }

  async function seed() {
    userId = (
      await db.prisma.user.create({
        data: { email: `buyer-${randomUUID()}@test.local`, passwordHash: 'x', fullName: 'Khách' },
      })
    ).id;
    const movie = (title: string) =>
      db.prisma.movie.create({
        data: {
          scheduleOpen: true,
          title,
          slug: `m-${randomUUID()}`,
          duration: 100,
          ageRating: 'P',
          releaseDate: new Date('2026-10-01'),
        },
      });
    ids.movieA = (await movie('Mắt Biếc')).id;
    ids.movieB = (await movie('Lật Mặt')).id;
    ids.room2d = await room('Phòng 2D', 'F2D');
    ids.roomImax = await room('Phòng IMAX', 'IMAX');
    const combo = await db.prisma.combo.create({ data: { name: 'Bắp nước', price: 60_000 } });

    const aDay1 = await showtime(ids.movieA, ids.room2d, vn('2026-11-01', '19:00'));
    const bDay1 = await showtime(ids.movieB, ids.roomImax, vn('2026-11-01', '20:00'));
    const aDay3 = await showtime(ids.movieA, ids.roomImax, vn('2026-11-03', '19:00'));
    // A showtime outside the range: its sale on 05/11 is not counted.
    const aDay5 = await showtime(ids.movieA, ids.room2d, vn('2026-11-05', '19:00'));

    // 01/11 (cinema day): 2D Mắt Biếc, 2 seats + 2 combos − 20 000 voucher.
    await sale({
      showtime: aDay1,
      seats: 2,
      seatPrice: 90_000,
      combo: { id: combo.id, unitPrice: 60_000, quantity: 2 },
      discount: 20_000,
      confirmedAt: vn('2026-11-01', '10:00'),
    });
    // 01/11 23:30 in Vietnam is still 01/11 (16:30 UTC): IMAX Lật Mặt, 3 seats, paid twice.
    await sale({
      showtime: bDay1,
      seats: 3,
      seatPrice: 120_000,
      confirmedAt: vn('2026-11-01', '23:30'),
      secondPayment: 'REFUND_REQUIRED',
    });
    // 03/11: IMAX Mắt Biếc, 1 seat at the counter, paid twice and refunded.
    await sale({
      showtime: aDay3,
      seats: 1,
      seatPrice: 120_000,
      channel: 'POS',
      confirmedAt: vn('2026-11-03', '09:00'),
      secondPayment: 'REFUNDED',
    });
    // Not revenue: an expired hold and a booking under review.
    await sale({
      showtime: aDay3,
      seats: 2,
      seatPrice: 120_000,
      status: 'EXPIRED',
      confirmedAt: vn('2026-11-03', '10:00'),
    });
    await sale({
      showtime: aDay3,
      seats: 1,
      seatPrice: 120_000,
      status: 'NEEDS_REVIEW',
      confirmedAt: vn('2026-11-03', '11:00'),
    });
    // Outside the range (04/11 00:30 in Vietnam).
    await sale({
      showtime: aDay5,
      seats: 1,
      seatPrice: 90_000,
      confirmedAt: vn('2026-11-04', '00:30'),
    });
  }

  /** Σ SUCCESS payments of the bookings CONFIRMED in the range: what the report must equal. */
  async function paidInRange(from: string, to: string): Promise<number> {
    const [row] = await db.prisma.$queryRaw<{ sum: bigint }[]>`
      SELECT coalesce(sum(p.amount), 0)::bigint AS sum
      FROM payments p JOIN bookings b ON b.id = p.booking_id
      WHERE p.status = 'SUCCESS' AND b.status = 'CONFIRMED'
        AND b.confirmed_at >= ${new Date(from)} AND b.confirmed_at < ${new Date(to)}`;
    return Number(row?.sum ?? 0);
  }

  it('splits revenue into tickets, combos and vouchers, equal to the SUCCESS payments', async () => {
    const result = await report('from=2026-11-01&to=2026-11-03');

    expect(result.totals).toEqual({
      bookings: 3,
      tickets: 6,
      ticketRevenue: 2 * 90_000 + 3 * 120_000 + 120_000,
      comboRevenue: 120_000,
      voucherDiscount: 20_000,
      revenue: 280_000 + 360_000 + 120_000,
      refunded: 120_000,
      refundOwed: 360_000,
    });
    expect(result.totals.revenue).toBe(
      await paidInRange(vn('2026-11-01', '00:00'), vn('2026-11-04', '00:00')),
    );
    expect(result.totals.revenue).toBe(
      result.totals.ticketRevenue + result.totals.comboRevenue - result.totals.voucherDiscount,
    );
    expect(result.byDay.map((day) => [day.date, day.revenue])).toEqual([
      ['2026-11-01', 640_000],
      ['2026-11-02', 0],
      ['2026-11-03', 120_000],
    ]);
    expect(result.byMovie.map((movie) => [movie.movieTitle, movie.revenue])).toEqual([
      ['Mắt Biếc', 400_000],
      ['Lật Mặt', 360_000],
    ]);
    // Showtimes starting 01/11–03/11: 3 × 10 seats, 2 + 3 + 1 sold (the review one lost its seat).
    expect(result.occupancy).toEqual({ showtimes: 3, soldSeats: 6, totalSeats: 30, rate: 0.2 });
  });

  it('filters by movie, room, room format and channel', async () => {
    const range = 'from=2026-11-01&to=2026-11-03';
    const movie = await report(`${range}&movieId=${ids.movieA}`);
    expect(movie.totals.revenue).toBe(400_000);
    expect(movie.filters.movieTitle).toBe('Mắt Biếc');
    expect((await report(`${range}&roomFormat=IMAX`)).totals.revenue).toBe(480_000);
    expect((await report(`${range}&roomId=${ids.room2d}`)).totals.revenue).toBe(280_000);
    const pos = await report(`${range}&channel=POS`);
    expect(pos.totals).toMatchObject({ revenue: 120_000, refunded: 120_000, refundOwed: 0 });
  });

  it('the xlsx rows add up to the report; the PDF is a PDF', async () => {
    const query = 'from=2026-11-01&to=2026-11-03';
    const json = await report(query);
    const res = await get(`/admin/reports/sales/export.xlsx?${query}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('doanh-thu_2026-11-01_2026-11-03.xlsx');
    const book = new ExcelJS.Workbook();
    const bytes = res.body as Buffer;
    // exceljs declares its own Buffer type; a plain ArrayBuffer of the same bytes satisfies it.
    await book.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
    const sum = (sheet: string, column: number) => {
      let total = 0;
      book.getWorksheet(sheet)!.eachRow((row, index) => {
        if (index > 1) total += Number(row.getCell(column).value ?? 0);
      });
      return total;
    };
    // Columns: label, bookings, tickets, ticket, combo, voucher, revenue.
    expect(sum('Theo ngày', 7)).toBe(json.totals.revenue);
    expect(sum('Theo phim', 7)).toBe(json.totals.revenue);
    expect(sum('Theo ngày', 3)).toBe(json.totals.tickets);
    expect(sum('Theo phim', 5)).toBe(json.totals.comboRevenue);

    const pdf = await get(`/admin/reports/sales/export.pdf?${query}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('400 beyond 92 days or with to before from; 403 for a customer', async () => {
    const long = await get('/admin/reports/sales?from=2026-01-01&to=2026-04-03');
    expect(long.status).toBe(400);
    expect(errorOf(long).code).toBe('VALIDATION_FAILED');
    expect((await get('/admin/reports/sales?from=2026-11-03&to=2026-11-01')).status).toBe(400);
    expect((await get('/admin/reports/sales/export.xlsx?from=2026-11-01')).status).toBe(400);
    const customer = app.get(AccessTokenIssuer).issue({ id: userId, role: Role.USER }).token;
    const res = await http()
      .get('/admin/reports/sales?from=2026-11-01&to=2026-11-03')
      .set('Authorization', `Bearer ${customer}`);
    expect(res.status).toBe(403);
  });
});

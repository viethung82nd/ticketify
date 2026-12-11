import { type CinemaPerformance, Role } from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf } from '../../support/http';
import { cinemaOpsHarness, PRICE } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const SNACK = 45_000;

/** Binary bodies (xlsx, pdf) as a Buffer. */
const binary = (res: NodeJS.ReadableStream, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/** UC-M11: the cinema's performance report, filters and exports. */
describe('UC-M11 cinema performance report (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function cinemaWithSales() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 5 });
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    await h.posSale(cashier.id, show.id, [show.seats[0]!.seatId, show.seats[1]!.seatId]);
    const customer = await h.newUser(Role.USER);
    await h.webPaidBooking(customer.id, show.id, [show.seats[5]!.seatId]);
    const combo = await prisma().combo.create({
      data: { name: `Bắp ${randomUUID()}`, price: SNACK },
    });
    const snack = await h.as(
      cashier.id,
      'post',
      '/staff/pos/concessions',
      { cinemaId: a.cinema.id, items: [{ comboId: combo.id, quantity: 1 }], method: 'CARD_POS' },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(snack.status).toBe(201);
    return { ...a, movie, show };
  }
  const get = async (managerId: string, cinemaId: string, query: string) =>
    h.as(managerId, 'get', `/manager/cinemas/${cinemaId}/performance${query}`);

  it('KPIs of this cinema only: ticket and snack revenue, occupancy, SPP, top movie, peak hour', async () => {
    const a = await cinemaWithSales();
    await cinemaWithSales(); // another cinema's sales must not show

    const res = await get(a.manager.id, a.cinema.id, '?preset=THIS_WEEK');
    expect(res.status).toBe(200);
    const body = bodyOf<CinemaPerformance>(res);
    expect(body.report).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(body.report.totals).toMatchObject({ tickets: 3, ticketRevenue: 3 * PRICE });
    expect(body.report.occupancy).toMatchObject({ showtimes: 1, soldSeats: 3, totalSeats: 10 });
    expect(body.concessionRevenue).toBe(SNACK);
    expect(body.spp).toBe(Math.round(SNACK / 3));
    expect(body.report.byMovie.map((m) => m.movieId)).toEqual([a.movie.id]);
    expect(body.peakHours).toEqual([{ hour: 19, tickets: 3 }]);
    expect(body.empty).toBe(false);
    expect(body.cinemaName).toBe(a.cinema.name);

    // Today (MC-25): the sales were made today.
    const today = bodyOf<CinemaPerformance>(await get(a.manager.id, a.cinema.id, ''));
    expect(today).toMatchObject({
      preset: 'TODAY',
      report: { from: '2026-12-01', to: '2026-12-01' },
    });
    expect(today.report.totals.tickets).toBe(3);
    const month = bodyOf<CinemaPerformance>(
      await get(a.manager.id, a.cinema.id, '?preset=THIS_MONTH'),
    );
    expect(month.report).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('channel and movie filters; 3a an empty range says so', async () => {
    const a = await cinemaWithSales();
    const web = bodyOf<CinemaPerformance>(
      await get(a.manager.id, a.cinema.id, '?preset=TODAY&channel=WEB'),
    );
    expect(web.report.totals.tickets).toBe(1);
    expect(web.concessionRevenue).toBe(0);
    const pos = bodyOf<CinemaPerformance>(
      await get(a.manager.id, a.cinema.id, '?preset=TODAY&channel=POS'),
    );
    expect(pos.report.totals.tickets).toBe(2);
    expect(pos.concessionRevenue).toBe(SNACK);

    const other = await h.movie({ duration: 90 });
    const none = bodyOf<CinemaPerformance>(
      await get(a.manager.id, a.cinema.id, `?preset=TODAY&movieId=${other.id}`),
    );
    expect(none).toMatchObject({ empty: true, spp: null, peakHours: [], concessionRevenue: 0 });
    const past = bodyOf<CinemaPerformance>(
      await get(a.manager.id, a.cinema.id, '?preset=CUSTOM&from=2026-10-01&to=2026-10-31'),
    );
    expect(past.empty).toBe(true);
    expect((await get(a.manager.id, a.cinema.id, '?preset=CUSTOM')).status).toBe(400);
    expect(
      (await get(a.manager.id, a.cinema.id, '?preset=CUSTOM&from=2026-01-01&to=2026-12-31')).status,
    ).toBe(400);
  });

  it('exports Excel and PDF; another cinema’s manager gets nothing', async () => {
    const a = await cinemaWithSales();
    const token = await h.tokenFor(a.manager.id);
    const xlsx = await h
      .withToken(
        token,
        'get',
        `/manager/cinemas/${a.cinema.id}/performance/export.xlsx?preset=THIS_WEEK`,
      )
      .buffer(true)
      .parse(binary as never);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await h
      .withToken(
        token,
        'get',
        `/manager/cinemas/${a.cinema.id}/performance/export.pdf?preset=THIS_WEEK`,
      )
      .buffer(true)
      .parse(binary as never);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const b = await h.cinemaWithManager();
    expect((await get(b.manager.id, a.cinema.id, '?preset=TODAY')).status).toBe(404);
  });
});

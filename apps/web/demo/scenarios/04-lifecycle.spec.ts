import { expect, test } from '@playwright/test';
import type { CheckInResponse, PosCheckoutResult, TicketPrint } from '@ticketify/shared';
import { DEMO_ACCOUNTS, DEMO_ROOM } from '../../../api/prisma/demo/config';
import { API_URL } from '../playwright.demo.config';
import { booking, eveningShowtime, seatStatus, signIn, vnDate } from '../support/api';
import { expectNoProblems, signInUi } from '../support/flows';
import { Stage, verified } from '../support/stage';

/** Doors open 25 minutes before the show: the demo show starts 20 minutes from now, on a 5-minute mark. */
function startingSoon(): Date {
  const step = 5 * 60_000;
  return new Date(Math.ceil((Date.now() + 20 * 60_000) / step) * step);
}

/**
 * Scenario 04: the whole lifecycle with no payment gateway, the way the product confirms a booking
 * without one: at the counter. An admin schedules a show that starts soon (API); the cashier holds
 * two seats (PENDING), takes cash and closes the sale (CONFIRMED, tickets ISSUED with signed QR
 * codes); the door checks a ticket in (CHECKED_IN) and refuses it the second time. The QR
 * signature, and the ticket's owner, are checked on the server.
 */
test('04 booking lifecycle: showtime → hold → confirmed at the counter → QR ticket → check-in', async ({
  browser,
  request,
}, testInfo) => {
  const startsAt = startingSoon();
  test.skip(
    new Date(startsAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10) !== vnDate(0),
    'The show would start after midnight in Vietnam: the door only lists today. Run it after 00:00.',
  );
  const admin = await signIn(request, DEMO_ACCOUNTS.admin.email);
  const { movie } = await eveningShowtime(request, 3);
  const rooms = (await (
    await request.get(`${API_URL}/admin/rooms`, { headers: admin })
  ).json()) as {
    id: string;
    name: string;
  }[];
  const room = rooms.find((r) => r.name === DEMO_ROOM.name);
  expect(room, 'the demo room from pnpm demo:setup').toBeDefined();
  const created = await request.post(`${API_URL}/admin/showtimes`, {
    headers: admin,
    data: { movieId: movie.id, roomId: room!.id, startsAt: startsAt.toISOString() },
  });
  expect(created.status()).toBe(201);
  const showtime = (await created.json()) as { id: string };
  verified(
    testInfo,
    `admin scheduled "${movie.title}" in ${DEMO_ROOM.name} at ${startsAt.toISOString()}`,
  );
  const seats = ['C5', 'C6'];

  const cashier = await Stage.open(browser, testInfo, { name: '04-lifecycle-pos' });
  let sale: PosCheckoutResult;
  try {
    const { page } = cashier;
    await signInUi(cashier, DEMO_ACCOUNTS.cashier.email);
    await page.goto('/staff/pos');
    await cashier.card(
      'BOOKING LIFECYCLE',
      'At the counter',
      'Showtime → seat hold → confirmed sale → QR ticket → check-in. No payment gateway involved.',
    );
    await cashier.caption(
      'POS · TILL SHIFT',
      'A cashier opens a till shift: every sale is recorded against it.',
    );
    await cashier.click(page.getByRole('status').getByRole('button', { name: 'Mở ca' }));
    const form = page.getByRole('form', { name: 'Mở ca' });
    await cashier.type(form.getByLabel('Tiền lẻ đầu ca'), '500000');
    await cashier.click(form.getByRole('button', { name: 'Mở ca' }));
    await cashier.click(page.getByRole('tab', { name: 'Vé & suất chiếu' }));

    await cashier.caption(
      'SHOWTIME',
      `The show just scheduled in ${DEMO_ROOM.name}, starting in about 20 minutes.`,
    );
    await cashier.click(
      page
        .getByRole('group', { name: 'Lọc theo phòng' })
        .getByRole('button', { name: DEMO_ROOM.name }),
    );
    await cashier.click(
      page.getByRole('list', { name: 'Suất còn bán' }).getByRole('button').first(),
    );
    for (const label of seats) await cashier.click(page.locator(`[data-seat="${label}"]`));
    await cashier.caption(
      'RESERVATION',
      'Same hold transaction as online: seats HELD, booking PENDING.',
    );
    const hold = page.waitForResponse(
      (res) => res.url().endsWith('/staff/pos/bookings') && res.request().method() === 'POST',
    );
    await cashier.click(page.getByRole('button', { name: `Giữ ghế (${seats.length})` }));
    expect((await hold).status()).toBe(201);
    expect(await seatStatus(request, showtime.id, seats)).toEqual(['HELD', 'HELD']);
    verified(testInfo, `counter hold: ${seats.join(', ')} HELD`);

    await cashier.caption(
      'CONFIRMATION',
      'Cash taken: one transaction confirms the booking and issues the tickets.',
    );
    await cashier.click(page.getByRole('button', { name: 'Đủ tiền' }));
    const checkout = page.waitForResponse(
      (res) =>
        /\/staff\/pos\/bookings\/[^/]+\/checkout$/.test(res.url()) &&
        res.request().method() === 'POST',
    );
    await cashier.click(page.getByRole('button', { name: 'Chốt đơn' }));
    sale = (await (await checkout).json()) as PosCheckoutResult;
    expect(sale.booking.status).toBe('CONFIRMED');
    await cashier.hold(2500);
    await cashier.screenshot('04-pos-sold');
  } finally {
    await cashier.close();
  }

  // The trusted state, from the API: confirmed, sold, two ISSUED tickets with signed QR codes.
  const cashierApi = await signIn(request, DEMO_ACCOUNTS.cashier.email);
  expect((await booking(request, cashierApi, sale.booking.id)).body.status).toBe('CONFIRMED');
  expect(await seatStatus(request, showtime.id, seats)).toEqual(['SOLD', 'SOLD']);
  const print = (await (
    await request.get(`${API_URL}/staff/bookings/${sale.booking.id}/print`, { headers: cashierApi })
  ).json()) as TicketPrint;
  expect(print.tickets.map((t) => t.status)).toEqual(['ISSUED', 'ISSUED']);
  expect(print.tickets.every((t) => t.qrPayload && t.qrImage?.startsWith('data:image/png'))).toBe(
    true,
  );
  verified(
    testInfo,
    `booking ${sale.booking.code} CONFIRMED, seats SOLD, 2 tickets ISSUED with QR images`,
  );

  // Ownership: a customer cannot see someone else's tickets (404, never 403).
  const customer = await signIn(request, DEMO_ACCOUNTS.customerA.email);
  const foreign = await request.get(`${API_URL}/bookings/${sale.booking.id}/tickets`, {
    headers: customer,
  });
  expect(foreign.status()).toBe(404);
  verified(testInfo, "another account asking for this booking's tickets gets 404");

  const door = await signIn(request, DEMO_ACCOUNTS.doorStaff.email);
  const scan = async (body: object) =>
    (await (
      await request.post(`${API_URL}/tickets/check-in`, {
        headers: door,
        data: { ...body, showtimeId: showtime.id },
      })
    ).json()) as CheckInResponse;
  const [first, second] = print.tickets as [TicketPrint['tickets'][0], TicketPrint['tickets'][0]];
  const forged = `${second.qrPayload!.slice(0, -4)}AAAA`;
  expect((await scan({ token: forged })).result).toBe('NOT_FOUND');
  verified(testInfo, 'a QR token with a forged signature is refused (NOT_FOUND)');

  const doorStage = await Stage.open(browser, testInfo, { name: '04-lifecycle-door' });
  try {
    const { page } = doorStage;
    await signInUi(doorStage, DEMO_ACCOUNTS.doorStaff.email);
    await page.goto('/staff/check-in');
    await expect(page.getByLabel('Mã vé hoặc mã đơn')).toBeVisible();
    await doorStage.card(
      'DIGITAL TICKET ISSUANCE',
      `Ticket ${first.code}`,
      `Seat ${first.seatLabel} · its QR code, as generated by the API: an HMAC-signed token, checked at the door.`,
      4500,
      first.qrImage!,
    );
    await doorStage.caption(
      'CHECK-IN',
      'Door staff pick the show; doors open 25 minutes before it starts.',
    );
    await doorStage.click(
      page
        .getByRole('region', { name: 'Suất chiếu hôm nay' })
        .getByRole('button', { name: new RegExp(DEMO_ROOM.name) })
        .first(),
    );
    const field = page.getByLabel('Mã vé hoặc mã đơn');
    await doorStage.caption(
      'QR TICKET',
      `Ticket ${first.code}, seat ${first.seatLabel}: scanned or typed at the door.`,
    );
    await doorStage.type(field, first.code);
    await doorStage.click(page.getByRole('button', { name: 'Soát vé', exact: true }));
    await expect(page.getByText('Cho vào').first()).toBeVisible();
    await doorStage.hold(2500);
    await doorStage.screenshot('04-door-ok');

    await doorStage.caption(
      'ONE ENTRY PER TICKET',
      'The same ticket again is refused: it is already CHECKED_IN.',
    );
    await doorStage.type(field, first.code);
    await doorStage.click(page.getByRole('button', { name: 'Soát vé', exact: true }));
    await expect(page.getByText('Đã soát rồi').first()).toBeVisible();
    await doorStage.hold(2500);
    await doorStage.screenshot('04-door-already-used');
    expectNoProblems(doorStage);
  } finally {
    await doorStage.close();
  }

  // The genuine QR token of the second ticket checks in; the first stays CHECKED_IN.
  expect((await scan({ token: second.qrPayload })).result).toBe('OK');
  const after = (await (
    await request.get(`${API_URL}/staff/showtimes/${showtime.id}/tickets`, { headers: door })
  ).json()) as { code: string; status: string }[];
  expect(after.map((t) => t.status).sort()).toEqual(['CHECKED_IN', 'CHECKED_IN']);
  verified(
    testInfo,
    'both tickets CHECKED_IN on the server (one typed at the door, one by its signed QR token)',
  );
});

import { expect, test } from '@playwright/test';
import { DEMO_ACCOUNTS } from '../../../api/prisma/demo/config';
import { booking, eveningShowtime, seatStatus, signIn } from '../support/api';
import { expectNoProblems, signInUi } from '../support/flows';
import { Stage, verified } from '../support/stage';

/**
 * Scenario 02: a signed-in customer picks seats and holds them. The hold is a PENDING booking with
 * the seats HELD on the server until its deadline; cancelling it gives them back at once. Online
 * payment (a bank transfer confirmed by the SePay webhook) is not configured in the demo, so the
 * customer cancels instead: scenario 04 confirms a booking the other real way, at the counter.
 */
test('02 customer booking: sign in → seats → hold (PENDING) → cancel (EXPIRED)', async ({
  browser,
  request,
}, testInfo) => {
  const pick = await eveningShowtime(request, 1);
  const seats = ['F5', 'F6'];
  const customer = await signIn(request, DEMO_ACCOUNTS.customerA.email);
  const stage = await Stage.open(browser, testInfo, { name: '02-booking' });
  const { page } = stage;
  try {
    await signInUi(stage, DEMO_ACCOUNTS.customerA.email);
    await stage.caption(
      'CUSTOMER BOOKING',
      'A customer signs in: short-lived JWT access token, refresh token in an httpOnly cookie.',
    );
    await stage.hold(1200);

    await page.goto(`/movies/${pick.movie.slug}`);
    await stage.click(page.locator(`[data-date="${pick.date}"]`));
    await stage.click(page.locator(`a[href*="${pick.showtimeId}"]`).first());
    await expect(page).toHaveURL(new RegExp(`showtime=${pick.showtimeId}`));

    await stage.caption(
      'SEAT SELECTION',
      `Choosing ${seats.join(' and ')}: VIP seats, priced by seat type and day type.`,
    );
    for (const label of seats) await stage.click(page.locator(`[data-seat="${label}"]`));
    const chosen = page.getByRole('list', { name: 'Danh sách ghế đã chọn' });
    for (const label of seats) await expect(chosen).toContainText(label);
    await stage.hold(1500);

    const next = page.getByRole('button', { name: 'Tiếp tục' });
    await expect(next).toBeEnabled();
    await stage.caption(
      'RESERVATION',
      'One transaction locks the seat rows (FOR UPDATE NOWAIT): all seats or none.',
    );
    await stage.hold(1200);
    await stage.click(next);

    await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
    const bookingId = page.url().split('/').pop()!;
    await expect(page.getByRole('timer', { name: 'Thời gian giữ ghế còn lại' })).toBeVisible();
    const held = await booking(request, customer, bookingId);
    expect(held.status).toBe(200);
    expect(held.body.status).toBe('PENDING');
    expect(held.body.seats.map((s) => s.label).sort()).toEqual(seats);
    expect(new Date(held.body.holdUntil).getTime()).toBeGreaterThan(Date.now());
    expect(await seatStatus(request, pick.showtimeId, seats)).toEqual(['HELD', 'HELD']);
    verified(
      testInfo,
      `booking ${held.body.code} is PENDING with ${seats.join(', ')} HELD on the server`,
    );

    await stage.caption(
      'BOOKING SUMMARY',
      'PENDING booking: seats held for everyone else until the countdown ends.',
    );
    await stage.hold(2500);
    await stage.screenshot('02-booking-pending');

    await stage.caption(
      'RELEASE',
      'Cancelling ends the booking and gives the seats back immediately.',
    );
    await stage.click(page.getByRole('button', { name: 'Hủy thanh toán' }));
    await stage.hold(1200);
    await stage.click(page.getByRole('button', { name: 'Hủy đơn', exact: true }));
    await expect
      .poll(async () => (await booking(request, customer, bookingId)).body.status)
      .toBe('EXPIRED');
    expect(await seatStatus(request, pick.showtimeId, seats)).toEqual(['AVAILABLE', 'AVAILABLE']);
    verified(testInfo, 'after cancel: booking EXPIRED, both seats AVAILABLE again');
    await stage.hold(2500);
    await stage.screenshot('02-booking-cancelled');
    expectNoProblems(stage);
  } finally {
    await stage.close();
  }
});

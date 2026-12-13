import { expect, test } from '@playwright/test';
import { API_URL } from '../playwright.config';
import { createScene } from './support/scene';
import { paidTransfer } from './support/sepay';

/**
 * The main customer flow end to end (ROADMAP 5.8, PLAN §10): sign in → pick a showtime → pick
 * seats → hold → pay by bank transfer (SePay simulated) → see the ticket. The browser drives the
 * real web app and API; only SePay is played by the test, with the same signed webhook a real
 * transfer would produce.
 */
test('sign in, pick seats, pay, see the confirmed booking and its tickets', async ({
  page,
  request,
}) => {
  const scene = await createScene(request);

  await test.step('sign in', async () => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(scene.user.email);
    await page.getByLabel('Mật khẩu').fill(scene.user.password);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await expect(page).not.toHaveURL(/\/login/);
  });

  await test.step('pick the showtime from the movie page', async () => {
    await page.goto(`/movies/${scene.movie.slug}`);
    await page.locator(`[data-date="${scene.date}"]`).click();
    await page.getByRole('link', { name: new RegExp(scene.room.name) }).click();
    // The seat map opens on the movie page itself, under the schedule.
    await expect(page).toHaveURL(
      new RegExp(`/movies/${scene.movie.slug}\\?.*showtime=${scene.showtime.id}`),
    );
  });

  let bookingId = '';
  await test.step('pick two seats and hold them', async () => {
    const continueButton = page.getByRole('button', { name: 'Tiếp tục' });
    await page.locator('[data-seat="A3"]').click();
    await page.locator('[data-seat="A4"]').click();
    await expect(page.getByRole('list', { name: 'Danh sách ghế đã chọn' })).toContainText('A3');
    await expect(page.getByRole('list', { name: 'Danh sách ghế đã chọn' })).toContainText('A4');
    // Enabled once the realtime connection is live.
    await expect(continueButton).toBeEnabled();
    await continueButton.click();

    await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
    bookingId = page.url().split('/').pop() ?? '';
    await expect(page.getByRole('timer', { name: 'Thời gian giữ ghế còn lại' })).toBeVisible();
  });

  let transfer = { transferContent: '', amount: 0 };
  await test.step('pay: the transfer details are shown on the page', async () => {
    const created = page.waitForResponse(
      (res) => res.url().endsWith('/payments/sepay') && res.request().method() === 'POST',
    );
    await page.getByTestId('pay-sepay').click();
    transfer = (await (await created).json()) as typeof transfer;
    await expect(page.getByTestId('sepay-content')).toHaveText(transfer.transferContent);
  });

  await test.step('the bank reports the transfer; the page sees the booking confirmed', async () => {
    const webhook = await request.post(
      `${API_URL}/payments/sepay/webhook`,
      paidTransfer(transfer.transferContent, transfer.amount),
    );
    expect(await webhook.json()).toEqual({ success: true });
    await expect(page.getByRole('status').filter({ hasText: 'Đã xác nhận' })).toBeVisible();
  });

  await test.step('the booking is confirmed, with its ticket download', async () => {
    await page.goto(`/bookings/${bookingId}`);
    await expect(page.getByRole('status').filter({ hasText: 'Đã xác nhận' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tải vé PDF' })).toBeVisible();

    await page.getByRole('button', { name: scene.user.fullName }).click();
    await page.getByRole('menuitem', { name: 'Vé của tôi' }).click();
    const row = page.getByRole('listitem').filter({ hasText: scene.room.name });
    await expect(row).toContainText('Đã xác nhận');
    await expect(row).toContainText('Ghế A3, A4');
  });

  await test.step('the two seats are sold for everyone', async () => {
    const map = (await (
      await request.get(`${API_URL}/showtimes/${scene.showtime.id}/seats`)
    ).json()) as {
      seats: { label: string; status: string }[];
    };
    const sold = map.seats.filter((seat) => seat.status === 'SOLD').map((seat) => seat.label);
    expect(sold.sort()).toEqual(['A3', 'A4']);
  });
});

test('a guest sees the seat map and signs in only at "Tiếp tục"', async ({ page, request }) => {
  const scene = await createScene(request);
  await page.goto(`/showtimes/${scene.showtime.id}/book`);
  await expect(page).toHaveURL(new RegExp(`/showtimes/${scene.showtime.id}/book`));
  await page.locator('[data-seat="A3"]').click();
  await expect(page.getByRole('list', { name: 'Danh sách ghế đã chọn' })).toContainText('A3');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page).toHaveURL(/\/login/);

  // After signing in the guest lands back on the seat map.
  await page.getByLabel('Email').fill(scene.user.email);
  await page.getByLabel('Mật khẩu').fill(scene.user.password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(new RegExp(`/showtimes/${scene.showtime.id}/book`));
});

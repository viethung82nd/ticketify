import { expect, test } from '@playwright/test';
import { eveningShowtime, seatMap } from '../support/api';
import { expectNoProblems } from '../support/flows';
import { Stage, verified } from '../support/stage';

/** Scenario 01: a guest finds a movie, its showtimes by cinema and day, and the live seat map. */
test('01 product discovery: home → movie → showtime → seat map', async ({
  browser,
  request,
}, testInfo) => {
  const pick = await eveningShowtime(request, 0);
  const stage = await Stage.open(browser, testInfo, { name: '01-discovery' });
  const { page } = stage;
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Đang chiếu' })).toBeVisible();
    await stage.card(
      'PORTFOLIO DEMO',
      'TICKETIFY',
      'Real-time cinema ticketing · NestJS · React · PostgreSQL · Redis · BullMQ',
      4000,
    );
    await stage.caption(
      'DISCOVER MOVIES',
      'Now-showing movies, imported from TMDB and served by the NestJS API.',
    );
    await stage.hold(1500);
    await stage.scroll(650);
    await stage.hold(1500);

    await page.goto('/movies');
    const card = page.locator(`a[href="/movies/${pick.movie.slug}"]`).first();
    await expect(card).toBeVisible();
    await stage.caption('DISCOVER MOVIES', 'The catalogue: filter by genre, age rating or cinema.');
    await stage.hold(1500);
    await stage.click(card);

    await expect(page).toHaveURL(new RegExp(`/movies/${pick.movie.slug}`));
    await expect(page.getByRole('heading', { level: 1 })).toContainText(pick.movie.title);
    verified(testInfo, `movie page shows "${pick.movie.title}"`);
    await stage.caption(
      'MOVIE DETAILS',
      'Cast, runtime, age rating, and the schedule of every cinema.',
    );
    await stage.hold(2200);

    const day = page.locator(`[data-date="${pick.date}"]`);
    await stage.moveTo(day);
    await stage.caption('SHOWTIMES', 'Pick a day and a cinema: showtimes are grouped by room.');
    await stage.click(day);
    const showtime = page.locator(`a[href*="${pick.showtimeId}"]`).first();
    await expect(showtime).toBeVisible();
    await stage.hold(1200);
    await stage.click(showtime);

    await expect(page).toHaveURL(new RegExp(`showtime=${pick.showtimeId}`));
    const seats = await seatMap(request, pick.showtimeId);
    await expect(page.locator('[data-seat]')).toHaveCount(seats.length);
    verified(
      testInfo,
      `seat map renders all ${seats.length} seats returned by GET /showtimes/:id/seats`,
    );
    await stage.moveTo(page.locator('[data-seat]').first());
    await stage.caption(
      'SEAT MAP',
      'The seat map opens under the schedule: standard, VIP and couple seats, live.',
    );
    await stage.hold(3000);
    await stage.screenshot('01-seat-map');
    expectNoProblems(stage);
  } finally {
    await stage.close();
  }
});

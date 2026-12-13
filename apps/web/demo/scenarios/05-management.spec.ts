import { expect, test } from '@playwright/test';
import { DEMO_ACCOUNTS } from '../../../api/prisma/demo/config';
import { API_URL } from '../playwright.demo.config';
import { signIn } from '../support/api';
import { expectNoProblems, signInUi } from '../support/flows';
import { Stage, verified } from '../support/stage';

/**
 * Scenario 05: the people who run the chain. An admin sees everything; a cinema manager sees only
 * their own cinema, and another cinema's data does not exist for them (404, never 403); a customer
 * cannot reach the admin API at all (403).
 */
test('05 management: admin chain-wide, manager scoped to their cinema, RBAC on the API', async ({
  browser,
  request,
}, testInfo) => {
  const cinemas = (await (await request.get(`${API_URL}/cinemas`)).json()) as {
    id: string;
    code: string;
    name: string;
  }[];
  const main = cinemas.find((c) => c.code === 'MAIN')!;
  const other = cinemas.find((c) => c.code === 'THUDUC')!;

  const admin = await Stage.open(browser, testInfo, { name: '05-management-admin' });
  try {
    const { page } = admin;
    await signInUi(admin, DEMO_ACCOUNTS.admin.email);
    await expect(page).toHaveURL(/\/admin/);
    await admin.card(
      'CINEMA MANAGEMENT',
      'Admin',
      'The whole chain: cinemas, rooms, movies, prices, users and reports.',
    );
    await admin.caption(
      'ADMIN · DASHBOARD',
      'Sales and occupancy across every cinema of the chain.',
    );
    await admin.hold(3500);
    await admin.screenshot('05-admin-dashboard');

    await page.goto('/admin/bookings');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await admin.caption(
      'ADMIN · BOOKINGS',
      'Every booking, online and at the counter, with its payment and tickets.',
    );
    await admin.hold(3000);

    await page.goto('/admin/movies');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await admin.caption(
      'ADMIN · MOVIES',
      'Imported from TMDB; an admin opens or locks each movie for scheduling.',
    );
    await admin.hold(3000);
    expectNoProblems(admin);
  } finally {
    await admin.close();
  }

  const manager = await Stage.open(browser, testInfo, { name: '05-management-manager' });
  try {
    const { page } = manager;
    await signInUi(manager, DEMO_ACCOUNTS.manager.email);
    await page.goto(`/manager/cinemas/${main.id}/schedule`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await manager.card(
      'CINEMA MANAGEMENT',
      'Cinema manager',
      `Scoped to their own cinema: ${main.name}.`,
    );
    await manager.caption(
      'MANAGER · SCHEDULE',
      'One column per room on a time grid: 15 min of ads, the film, 15 min of cleaning.',
    );
    await manager.hold(4500);
    await manager.screenshot('05-manager-schedule');
    expectNoProblems(manager);
  } finally {
    await manager.close();
  }

  // The rules, checked on the API itself.
  const managerApi = await signIn(request, DEMO_ACCOUNTS.manager.email);
  expect(
    (await request.get(`${API_URL}/manager/cinemas/${main.id}`, { headers: managerApi })).status(),
  ).toBe(200);
  expect(
    (await request.get(`${API_URL}/manager/cinemas/${other.id}`, { headers: managerApi })).status(),
  ).toBe(404);
  verified(testInfo, `manager: own cinema 200, the other cinema (${other.code}) 404`);
  expect((await request.get(`${API_URL}/admin/showtimes`, { headers: managerApi })).status()).toBe(
    403,
  );
  const customerApi = await signIn(request, DEMO_ACCOUNTS.customerA.email);
  expect((await request.get(`${API_URL}/admin/showtimes`, { headers: customerApi })).status()).toBe(
    403,
  );
  expect((await request.get(`${API_URL}/admin/showtimes`)).status()).toBe(401);
  verified(
    testInfo,
    'admin-only API (GET /admin/showtimes): manager 403, customer 403, anonymous 401',
  );
});

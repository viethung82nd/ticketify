import { randomUUID } from 'node:crypto';
import { type Browser, expect, type Page, test, type TestInfo } from '@playwright/test';
import { DEMO, DEMO_ACCOUNTS } from '../../../api/prisma/demo/config';
import { API_URL } from '../playwright.demo.config';
import { booking, eveningShowtime, seatMap, seatStatus, signIn } from '../support/api';
import { expectNoProblems, signInUi } from '../support/flows';
import { Stage, verified } from '../support/stage';

const HALF = { width: 960, height: 1080 };

/** A signed-in session, made off camera: the refresh cookie restores it in the recorded context. */
async function session(browser: Browser, testInfo: TestInfo, email: string) {
  const stage = await Stage.open(browser, testInfo, {
    name: `03-login-${email.split('@')[0]}`,
    record: false,
  });
  await signInUi(stage, email);
  const state = await stage.context.storageState();
  await stage.close();
  return state;
}

/** Socket.IO frames the page receives: the proof that an update was pushed, not re-fetched. */
function pushed(page: Page): string[] {
  const frames: string[] = [];
  page.on('websocket', (ws) =>
    ws.on('framereceived', (frame) => frames.push(String(frame.payload))),
  );
  return frames;
}

/**
 * Scenario 03: two customers, two independent browser sessions, one seat. Both press "Tiếp tục" in
 * the same instant: PostgreSQL row locks let exactly one hold win, the other gets 409. The loser's
 * map shows the seat held; even a direct API call for it is refused. When the winner's hold runs
 * out, the BullMQ expiry job ends the booking and the release is pushed over Socket.IO to the
 * loser's map, which can then take the seat.
 */
test('03 concurrency: one seat, two sessions, exactly one hold; expiry releases it live', async ({
  browser,
  request,
}, testInfo) => {
  const pick = await eveningShowtime(request, 2);
  const label = 'D6';
  const seatId = (await seatMap(request, pick.showtimeId)).find((s) => s.label === label)!.id;
  const [stateA, stateB] = [
    await session(browser, testInfo, DEMO_ACCOUNTS.customerA.email),
    await session(browser, testInfo, DEMO_ACCOUNTS.customerB.email),
  ];
  const a = await Stage.open(browser, testInfo, {
    name: '03-concurrency-a',
    viewport: HALF,
    cursor: '#f2a477',
    storageState: stateA,
    captionAt: 'top',
  });
  const b = await Stage.open(browser, testInfo, {
    name: '03-concurrency-b',
    viewport: HALF,
    cursor: '#7dd3fc',
    storageState: stateB,
    captionAt: 'top',
  });
  const frames = { a: pushed(a.page), b: pushed(b.page) };
  try {
    await Promise.all([a, b].map((s) => s.page.goto(`/showtimes/${pick.showtimeId}/book`)));
    await Promise.all(
      [a, b].map((s) => expect(s.page.locator(`[data-seat="${label}"]`)).toBeVisible()),
    );
    await Promise.all([
      a.card(
        'TWO SESSIONS · ONE SEAT',
        'Customer A',
        'Signed in as a different account in its own browser context.',
        2600,
      ),
      b.card(
        'TWO SESSIONS · ONE SEAT',
        'Customer B',
        'Signed in as a different account in its own browser context.',
        2600,
      ),
    ]);
    await Promise.all([
      a.caption('CUSTOMER A', `Both customers want seat ${label}.`),
      b.caption('CUSTOMER B', `Both customers want seat ${label}.`),
    ]);
    for (const s of [a, b]) await s.click(s.page.locator(`[data-seat="${label}"]`));
    const next = (s: Stage) => s.page.getByRole('button', { name: 'Tiếp tục' });
    await Promise.all([a, b].map((s) => expect(next(s)).toBeEnabled()));
    await Promise.all([a, b].map((s) => s.moveTo(next(s))));
    await Promise.all([
      a.caption('REAL-TIME SEAT RESERVATION', 'Both press “Tiếp tục” in the same instant…'),
      b.caption('REAL-TIME SEAT RESERVATION', 'Both press “Tiếp tục” in the same instant…'),
    ]);
    await a.hold(1500);
    await Promise.all([next(a).click(), next(b).click()]);

    // Exactly one session reaches its booking page; the other stays with a notice.
    const won = async (s: Stage) =>
      s.page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 8_000 }).then(
        () => true,
        () => false,
      );
    const [aWon, bWon] = await Promise.all([won(a), won(b)]);
    expect([aWon, bWon].filter(Boolean)).toHaveLength(1);
    const [winner, loser] = aWon ? [a, b] : [b, a];
    const [winnerEmail, loserEmail] = aWon
      ? [DEMO_ACCOUNTS.customerA.email, DEMO_ACCOUNTS.customerB.email]
      : [DEMO_ACCOUNTS.customerB.email, DEMO_ACCOUNTS.customerA.email];
    const winnerId = winner.page.url().split('/').pop()!;
    await expect(loser.page.getByRole('alert')).toBeVisible();
    await winner.top();
    await loser.moveTo(loser.page.locator(`[data-seat="${label}"]`));
    const winnerHeaders = await signIn(request, winnerEmail);
    const held = await booking(request, winnerHeaders, winnerId);
    expect(held.body.status).toBe('PENDING');
    expect(await seatStatus(request, pick.showtimeId, [label])).toEqual(['HELD']);
    verified(
      testInfo,
      `simultaneous holds: exactly one PENDING booking (${aWon ? 'A' : 'B'}), the other refused, ${label} HELD`,
    );
    await expect(loser.page.locator(`[data-seat="${label}"]`)).not.toHaveAttribute(
      'data-status',
      'AVAILABLE',
    );

    await Promise.all([
      winner.caption('WINNER', 'PostgreSQL row lock won: the booking is PENDING, the seat HELD.'),
      loser.caption(
        'REFUSED',
        'The second hold got 409 at once: no wait, no deadlock, no double sale.',
      ),
    ]);
    await winner.hold(3500);

    // Not just the UI: the server refuses the seat to the loser.
    const loserHeaders = await signIn(request, loserEmail);
    const direct = await request.post(`${API_URL}/bookings`, {
      headers: { ...loserHeaders, 'Idempotency-Key': `demo-${randomUUID()}` },
      data: { showtimeId: pick.showtimeId, seatIds: [seatId] },
    });
    expect(direct.status()).toBe(409);
    expect(((await direct.json()) as { code: string }).code).toBe('SEAT_UNAVAILABLE');
    verified(
      testInfo,
      'a direct POST /bookings for the held seat by the other customer: 409 SEAT_UNAVAILABLE',
    );
    await loser.caption(
      'SERVER-SIDE',
      'Even a direct API call for the seat is refused: 409 SEAT_UNAVAILABLE.',
    );
    await loser.hold(3000);

    // The hold runs out: the worker's BullMQ job expires it and pushes the release.
    await Promise.all([
      winner.caption(
        'HOLD EXPIRY',
        `The hold lasts ${DEMO.holdTtlSeconds} s in this demo (10 min in production).`,
      ),
      loser.caption('WAITING', 'A BullMQ delayed job will expire the hold and release the seat.'),
    ]);
    const before = frames[aWon ? 'b' : 'a'].length;
    await expect
      .poll(async () => (await booking(request, winnerHeaders, winnerId)).body.status, {
        timeout: (DEMO.holdTtlSeconds + 45) * 1000,
        intervals: [1000],
      })
      .toBe('EXPIRED');
    verified(testInfo, `the worker expired booking ${held.body.code}: status EXPIRED`);
    await expect(loser.page.locator(`[data-seat="${label}"]`)).toHaveAttribute(
      'data-status',
      'AVAILABLE',
    );
    const released = frames[aWon ? 'b' : 'a']
      .slice(before)
      .some((f) => f.includes('seat:released') && f.includes(seatId));
    expect(released, 'seat:released pushed over Socket.IO to the other session').toBe(true);
    verified(
      testInfo,
      `seat:released for ${label} reached the other session over Socket.IO; its map shows it AVAILABLE`,
    );
    await Promise.all([
      winner.caption('EXPIRED', 'The worker ended the booking and gave the seat back.'),
      loser.caption(
        'RELEASED LIVE',
        `${label} turned free on this map by a Socket.IO push, no reload.`,
      ),
    ]);
    await loser.hold(3500);

    await loser.click(loser.page.locator(`[data-seat="${label}"]`));
    await loser.click(next(loser));
    await expect(loser.page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
    await loser.top();
    const second = await booking(request, loserHeaders, loser.page.url().split('/').pop()!);
    expect(second.body.status).toBe('PENDING');
    verified(
      testInfo,
      `the released seat is held again by the other customer (booking ${second.body.code} PENDING)`,
    );
    await loser.caption('SECOND CHANCE', `${label} is now held by this customer.`);
    await loser.hold(3000);
    await Promise.all([winner.screenshot('03-winner-expired'), loser.screenshot('03-loser-holds')]);
    expectNoProblems(a, b);
  } finally {
    await a.close();
    await b.close();
  }
});

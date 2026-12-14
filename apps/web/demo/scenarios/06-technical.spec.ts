import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { Stage, verified } from '../support/stage';

const ROOT = resolve(import.meta.dirname, '../../../..');

/**
 * Every statement here is checked against the code (file named on the slide's footer) or a
 * measured result in the repository; nothing is a target or an estimate.
 */
interface Slide {
  kicker: string;
  title: string;
  points?: string[];
  html?: string;
  source: string;
}

const lifecycle = `
<div class="flow">
  <div class="lane"><b>Booking</b><span class="s">PENDING</span>→<span class="s ok">CONFIRMED</span><span class="or">or</span><span class="s">EXPIRED</span><span class="or">or</span><span class="s warn">NEEDS_REVIEW</span></div>
  <div class="lane"><b>Seat</b><span class="s">AVAILABLE</span>→<span class="s">HELD</span>→<span class="s ok">SOLD</span><span class="or">or back to</span><span class="s">AVAILABLE</span></div>
  <div class="lane"><b>Ticket</b><span class="s">ISSUED</span>→<span class="s ok">CHECKED_IN</span><span class="or">or</span><span class="s">VOID</span></div>
</div>
<ul><li>Hold: one transaction, seats HELD and booking PENDING together, all or nothing.</li>
<li>Confirm (bank transfer webhook, or cash at the counter): one transaction marks seats SOLD, the booking CONFIRMED and issues the tickets.</li>
<li>A payment that arrives after its seats were lost goes to NEEDS_REVIEW, never to a double sale.</li></ul>`;

const SLIDES: Slide[] = [
  {
    kicker: 'SYSTEM ARCHITECTURE',
    title: 'One API, one worker, PostgreSQL as the source of truth',
    html: `<div class="diagram">${readFileSync(resolve(ROOT, 'docs/architecture/architecture.svg'), 'utf8')}</div>`,
    source: 'docs/architecture/architecture.svg',
  },
  {
    kicker: 'BOOKING LIFECYCLE',
    title: 'States are rows, changed only inside transactions',
    html: lifecycle,
    source: 'apps/api/prisma/schema.prisma (BookingStatus, ShowtimeSeatStatus, TicketStatus)',
  },
  {
    kicker: 'CONCURRENCY CONTROL',
    title: 'PostgreSQL decides who gets a seat',
    points: [
      'A hold locks its seat rows with <code>SELECT … FOR UPDATE NOWAIT</code>, ordered by seat id: no deadlock, no queue — the loser gets <code>409</code> at once.',
      'An exclusion constraint refuses two overlapping showtimes in one room.',
      'Partial unique indexes allow one live ticket per seat and one successful payment per booking.',
      'Idempotency keys make a retried hold return the same booking.',
    ],
    source: 'apps/api/src/modules/bookings/booking.service.ts · prisma/migrations/*_db_constraints',
  },
  {
    kicker: 'REDIS',
    title: 'Realtime fan-out, queues and rate limits — not seat ownership',
    points: [
      'Socket.IO with the Redis adapter: every API instance and the worker reach the same showtime room.',
      'Seat events (held, released, sold) are emitted only after the transaction commits.',
      'BullMQ queues and per-user / per-IP rate limits live in Redis.',
      'If Redis drops, the worst case is a late screen update: holds are decided in PostgreSQL.',
    ],
    source: 'apps/api/src/modules/realtime/realtime-io.adapter.ts · seat-events.ts',
  },
  {
    kicker: 'BACKGROUND JOBS · BULLMQ',
    title: 'A transactional outbox feeds the worker',
    points: [
      'Hold expiry: a delayed job per booking plus a sweep; it re-checks under a row lock, so a retry is harmless.',
      'Ticket delivery: PDF with QR codes to S3-compatible storage, then the email.',
      'Tests kill the worker after commit and break SMTP and storage: no ticket is lost or issued twice.',
    ],
    source: 'apps/api/src/infra/outbox · infra/queue · modules/bookings/booking-expiry.*',
  },
  {
    kicker: 'QR TICKETS',
    title: 'Signed codes, verified at the door',
    points: [
      'Each ticket carries <code>code.signature</code>: HMAC-SHA256 with a server secret, compared in constant time.',
      'The door answers OK, ALREADY_USED, WRONG_SHOWTIME, TOO_EARLY, VOID or NOT_FOUND; a check-in can be undone for 30 s.',
      'Tickets belong to their booking’s account: anyone else gets 404.',
    ],
    source: 'apps/api/src/modules/tickets/ticket-token.ts · check-in.service.ts',
  },
  {
    kicker: 'AUTHENTICATION & RBAC',
    title: 'Five roles, scoped down to the cinema',
    points: [
      'Short-lived JWT access tokens, refresh token in an httpOnly cookie; passwords hashed with argon2id.',
      'Customer, counter staff, door staff, cinema manager, admin — each route declares who may call it.',
      'Managers and staff are bound to cinemas (door staff to rooms), filtered inside SQL; another cinema’s data answers 404.',
    ],
    source: 'apps/api/src/modules/auth · common/guards · modules/cinemas/cinema-access.guard.ts',
  },
  {
    kicker: 'TESTING',
    title: 'From unit tests to contention scenarios',
    points: [
      'Unit tests (Jest, Vitest) and integration tests on real PostgreSQL and Redis (Testcontainers), with a coverage gate in CI.',
      'Scenario A: 500 users hold the same seat at once — exactly 1 succeeds, 499 get a clean 409, 0 server errors.',
      'Scenarios B–D: overlapping seat groups, webhook abuse, a worker killed mid-job.',
      'Playwright: the booking flow end to end, and this demo, which checks every state it shows.',
    ],
    source: 'apps/api/test · .github/workflows · apps/web/e2e · apps/web/demo',
  },
  {
    kicker: 'LOAD TEST · MEASURED',
    title: 'k6 on one 4-core laptop (generator, API, worker and databases together)',
    points: [
      'Mixed traffic: 150 iterations/s (≈ 243 req/s), 0 % errors; p95 of the GETs 131–357 ms.',
      'One hot showtime: up to 150 iterations/s with 0 % errors; ceiling ≈ 188 req/s.',
      '0 double-sold seats after all 40 runs, checked in SQL; 0 deadlocks. The limit was Node CPU, not PostgreSQL.',
      'A separate measurement from the two-browser demo above, which shows correctness, not throughput.',
    ],
    source: 'docs/operations/load-test.md · load-tests/results',
  },
];

const STYLE = `
*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;overflow:hidden;background:radial-gradient(1400px 800px at 30% 20%,#2a2457,#120f26);color:#f4f1ff;font-family:'Be Vietnam Pro',system-ui,sans-serif}
.slide{position:absolute;inset:0;padding:96px 140px;display:flex;flex-direction:column;gap:28px;opacity:0;transition:opacity .6s}
.slide.on{opacity:1}
small{color:#f2a477;font-weight:700;letter-spacing:.18em;font-size:22px}
h1{margin:0;font-size:56px;line-height:1.15;font-weight:700;max-width:1500px}
ul{margin:12px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:26px;max-width:1500px}
li{font-size:32px;line-height:1.4;padding-left:34px;position:relative;color:#e3defa}
li:before{content:'';position:absolute;left:0;top:18px;width:12px;height:12px;border-radius:50%;background:#f2a477}
code{font-family:ui-monospace,Consolas,monospace;font-size:.88em;background:rgba(255,255,255,.1);padding:2px 10px;border-radius:8px}
footer{margin-top:auto;font-size:20px;color:#9a93c4;font-family:ui-monospace,Consolas,monospace}
.diagram{background:#fff;border-radius:22px;padding:18px;align-self:center;height:740px}
.diagram svg{height:100%;width:auto;display:block}
.flow{display:flex;flex-direction:column;gap:22px;margin-top:8px}
.lane{display:flex;align-items:center;gap:18px;font-size:30px;color:#cfc8f0}
.lane b{width:150px;color:#f4f1ff}
.s{padding:10px 22px;border-radius:14px;background:rgba(255,255,255,.1);font-family:ui-monospace,Consolas,monospace;font-size:26px;color:#f4f1ff}
.s.ok{background:#2f6f5a}.s.warn{background:#7a4b2a}.or{font-size:22px;color:#9a93c4}
`;

/**
 * Scenario 06: the technical segment of the video, as slides drawn in a recorded page. Facts only
 * from the code and from measured results in the repository.
 */
test('06 technical highlights', async ({ browser }, testInfo) => {
  const stage = await Stage.open(browser, testInfo, { name: '06-technical' });
  const { page } = stage;
  try {
    const body = SLIDES.map(
      (s, i) => `<section class="slide" id="s${i}"><small>${s.kicker}</small><h1>${s.title}</h1>
        ${s.html ?? `<ul>${(s.points ?? []).map((p) => `<li>${p}</li>`).join('')}</ul>`}
        <footer>${s.source}</footer></section>`,
    ).join('');
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${STYLE}</style>${body}`);
    await expect(page.locator('section.slide')).toHaveCount(SLIDES.length);
    await expect(page.locator('.diagram svg')).toHaveCount(1);
    for (let i = 0; i < SLIDES.length; i++) {
      await page.evaluate((n) => {
        document.querySelectorAll('.slide').forEach((el, k) => el.classList.toggle('on', k === n));
      }, i);
      await stage.hold(i === 0 ? 8000 : 7000);
      if (i === 0 || i === SLIDES.length - 1) await stage.screenshot(`06-slide-${i + 1}`);
    }
    await stage.card('PORTFOLIO DEMO', 'TICKETIFY', 'github.com/viethung82nd/ticketify', 4000);
    verified(
      testInfo,
      `${SLIDES.length} slides rendered, each citing its source in the repository`,
    );
  } finally {
    await stage.close();
  }
});

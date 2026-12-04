/**
 * Adds 50 demo customers WITH HISTORY to the LOCAL development database, so the admin screens
 * (orders, reports, users, reviews, loyalty) have something to show:
 * - users `khach01@demo.ticketify.local` … `khach50@…`, password = SEED_USER_PASSWORD;
 * - CONFIRMED bookings on the seeded showtimes (past and upcoming), written like a paid booking
 *   is: SOLD showtime seats, tickets (most past ones checked in), a SUCCESS payment, loyalty
 *   points (EARN ledger row, lifetime spend, tier); a few EXPIRED abandoned holds;
 * - 1–5 star reviews by users who saw the movie, then the movies' review counters.
 *
 *   pnpm --filter @ticketify/api db:demo-users              # adds them (stops if already there)
 *   pnpm --filter @ticketify/api db:demo-users -- --reset   # removes them and their data, re-adds
 *   pnpm --filter @ticketify/api db:demo-users -- --remove  # only removes them
 *
 * Refuses a non-local database. Seats are taken only while AVAILABLE, so real bookings win.
 */
import { hash } from '@node-rs/argon2';
import { pointsFor, LOYALTY, tierFor } from '@ticketify/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnv } from 'dotenv';
import { randomInt } from 'node:crypto';
import { PrismaClient } from '../src/generated/prisma/client';
import { bookingCode } from '../src/modules/bookings/booking-rules';
import { loadSeedEnv } from '../prisma/seed/env';

loadEnv({ path: ['.env', '../../.env'], quiet: true });

const USER_COUNT = 50;
const EMAIL_DOMAIN = 'demo.ticketify.local';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const FAMILY = [
  'Nguyễn',
  'Trần',
  'Lê',
  'Phạm',
  'Hoàng',
  'Huỳnh',
  'Phan',
  'Vũ',
  'Võ',
  'Đặng',
  'Bùi',
  'Đỗ',
  'Hồ',
  'Ngô',
  'Dương',
  'Lý',
];
const MIDDLE = [
  'Văn',
  'Thị',
  'Minh',
  'Thanh',
  'Ngọc',
  'Hữu',
  'Quốc',
  'Thu',
  'Gia',
  'Bảo',
  'Đức',
  'Khánh',
];
const GIVEN = [
  'An',
  'Bình',
  'Châu',
  'Dũng',
  'Giang',
  'Hà',
  'Hải',
  'Hạnh',
  'Hiếu',
  'Hoa',
  'Hùng',
  'Khoa',
  'Lan',
  'Linh',
  'Long',
  'Mai',
  'Nam',
  'Ngân',
  'Nhi',
  'Phong',
  'Phúc',
  'Quân',
  'Quỳnh',
  'Sơn',
  'Tâm',
  'Thảo',
  'Trang',
  'Trung',
  'Tú',
  'Vy',
  'Yến',
];
const REVIEWS: Record<number, (string | null)[]> = {
  5: [
    'Phim quá hay, xem xong vẫn còn nổi da gà!',
    'Âm thanh và hình ảnh tuyệt vời, đáng tiền vé.',
    'Cốt truyện cuốn từ đầu đến cuối, sẽ xem lại.',
    null,
  ],
  4: [
    'Phim hay, diễn viên diễn tốt, đoạn giữa hơi chậm.',
    'Khá ổn, hợp đi xem cùng gia đình.',
    'Kỹ xảo đẹp, kết hơi vội một chút.',
    null,
  ],
  3: ['Tạm được, không như kỳ vọng.', 'Xem giải trí được, nội dung hơi dễ đoán.', null],
  2: ['Hơi dài và nhàm, chỉ hợp với fan.', 'Kịch bản yếu, tiếc cho dàn diễn viên.'],
  1: ['Không hợp gu mình lắm.'],
};
const PROVIDERS = ['VNPAY', 'MOMO', 'SEPAY'] as const;

const pick = <T>(items: readonly T[]): T => items[randomInt(items.length)]!;
/** Ticket code like the API's (seat-settlement TicketCodes): 12 chars, no 0/O/1/I. */
const ticketCode = () => bookingCode() + bookingCode().slice(0, 2);
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');

function checkLocal(url: string): void {
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host))
    throw new Error(`Refusing to write to a non-local database (${host})`);
}

/** Removes the demo users and everything they caused; their seats go back on sale. */
async function removeDemo(prisma: PrismaClient): Promise<number> {
  const users = await prisma.user.findMany({
    where: { email: { endsWith: `@${EMAIL_DOMAIN}` } },
    select: { id: true },
  });
  if (users.length === 0) return 0;
  const userIds = users.map((u) => u.id);
  const bookings = await prisma.booking.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const bookingIds = bookings.map((b) => b.id);
  const movies = await prisma.review.findMany({
    where: { userId: { in: userIds } },
    select: { movieId: true },
    distinct: ['movieId'],
  });
  await prisma.$transaction([
    prisma.ticket.deleteMany({ where: { bookingId: { in: bookingIds } } }),
    prisma.payment.deleteMany({ where: { bookingId: { in: bookingIds } } }),
    prisma.showtimeSeat.updateMany({
      where: { bookingId: { in: bookingIds } },
      data: { status: 'AVAILABLE', bookingId: null, heldUntil: null },
    }),
    prisma.loyaltyPointLedger.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.booking.deleteMany({ where: { id: { in: bookingIds } } }),
    prisma.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);
  await recountReviews(
    prisma,
    movies.map((m) => m.movieId),
  );
  return users.length;
}

/** Same counters as ReviewsService.recount. */
async function recountReviews(prisma: PrismaClient, movieIds: string[]): Promise<void> {
  for (const movieId of movieIds) {
    await prisma.$executeRaw`
      UPDATE movies m SET review_count = s.count, rating_total = s.total
      FROM (SELECT count(*)::int AS count, COALESCE(sum(rating), 0)::int AS total
            FROM reviews WHERE movie_id = ${movieId}::uuid AND status = 'VISIBLE') s
      WHERE m.id = ${movieId}::uuid`;
  }
}

/** `n` side-by-side AVAILABLE seats in one row (no couple seats), or null. */
async function freeRun(prisma: PrismaClient, showtimeId: string, n: number) {
  const seats = await prisma.showtimeSeat.findMany({
    where: { showtimeId, status: 'AVAILABLE', seat: { type: { not: 'COUPLE' }, isActive: true } },
    select: { seatId: true, price: true, seat: { select: { row: true, number: true } } },
  });
  const rows = new Map<string, typeof seats>();
  for (const s of seats) rows.set(s.seat.row, [...(rows.get(s.seat.row) ?? []), s]);
  const runs: (typeof seats)[] = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.seat.number - b.seat.number);
    for (let i = 0; i + n <= row.length; i++) {
      const run = row.slice(i, i + n);
      if (run.at(-1)!.seat.number - run[0]!.seat.number === n - 1) runs.push(run);
    }
  }
  return runs.length ? pick(runs) : null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const env = loadSeedEnv(process.env);
  checkLocal(env.DATABASE_URL);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    if (args.includes('--reset') || args.includes('--remove')) {
      console.log(`Removed ${await removeDemo(prisma)} demo users and their data`);
      if (args.includes('--remove')) return;
    } else if (await prisma.user.count({ where: { email: { endsWith: `@${EMAIL_DOMAIN}` } } })) {
      console.log('Demo users already exist: run with --reset to rebuild them');
      return;
    }

    // eslint-disable-next-line no-restricted-syntax -- a standalone script has no ClockService
    const now = Date.now();
    const passwordHash = await hash(env.SEED_USER_PASSWORD);
    const checker = await prisma.user.findFirst({
      where: { role: { in: ['STAFF', 'TICKET_CHECKER'] } },
      select: { id: true },
    });
    const showtimes = await prisma.showtime.findMany({
      where: { status: 'SCHEDULED', movie: { status: { not: 'ENDED' } } },
      select: { id: true, movieId: true, startsAt: true, endsAt: true },
    });
    if (showtimes.length === 0) throw new Error('No showtimes: run pnpm db:seed first');

    let bookingCount = 0;
    const reviewed = new Set<string>();
    for (let i = 1; i <= USER_COUNT; i++) {
      const nn = String(i).padStart(2, '0');
      const createdAt = new Date(now - (10 + randomInt(170)) * DAY);
      const user = await prisma.user.create({
        data: {
          email: `khach${nn}@${EMAIL_DOMAIN}`,
          fullName: `${pick(FAMILY)} ${pick(MIDDLE)} ${pick(GIVEN)}`,
          phone: randomInt(3) ? `09${digits(8)}` : null,
          dateOfBirth: randomInt(2)
            ? new Date(Date.UTC(1975 + randomInt(30), randomInt(12), 1 + randomInt(28)))
            : null,
          passwordHash,
          createdAt,
          updatedAt: createdAt,
        },
      });

      // Most people book a few times; some never do (they only browse).
      let spend = 0;
      let points = 0;
      const watched: { movieId: string; endsAt: Date }[] = [];
      // One in ten is a regular (enough spend for the VIP tier).
      const count = i % 10 === 0 ? 14 + randomInt(6) : pick([0, 1, 1, 2, 2, 3, 3, 4, 5, 6]);
      for (let b = 0; b < count; b++) {
        const showtime = pick(showtimes);
        const run = await freeRun(prisma, showtime.id, pick([1, 2, 2, 2, 3, 4]));
        if (!run) continue;
        const past = showtime.startsAt.getTime() < now;
        const booked = new Date(
          Math.min(
            now - 5 * MINUTE,
            showtime.startsAt.getTime() - (1 + randomInt(96)) * 60 * MINUTE,
          ),
        );
        const total = run.reduce((sum, s) => sum + s.price, 0);
        const code = bookingCode();
        const base = {
          code,
          userId: user.id,
          showtimeId: showtime.id,
          subtotal: total,
          total,
          expiresAt: new Date(booked.getTime() + 15 * MINUTE),
          holdUntil: new Date(booked.getTime() + 10 * MINUTE),
          idempotencyKey: `demo-${code}`,
          requestHash: code,
          createdAt: booked,
          seats: {
            create: run.map((s) => ({ showtimeId: showtime.id, seatId: s.seatId, price: s.price })),
          },
        };

        // An abandoned hold: the seats were never taken.
        if (!past && randomInt(6) === 0) {
          await prisma.booking.create({
            data: { ...base, status: 'EXPIRED', updatedAt: base.expiresAt },
          });
          bookingCount++;
          continue;
        }

        const paidAt = new Date(booked.getTime() + (1 + randomInt(4)) * MINUTE);
        const provider = pick(PROVIDERS);
        const earned = pointsFor(total);
        const ok = await prisma
          .$transaction(async (tx) => {
            const booking = await tx.booking.create({
              data: {
                ...base,
                status: 'CONFIRMED',
                confirmedAt: paidAt,
                emailSentAt: paidAt,
                updatedAt: paidAt,
              },
            });
            const taken = await tx.showtimeSeat.updateMany({
              where: {
                showtimeId: showtime.id,
                seatId: { in: run.map((s) => s.seatId) },
                status: 'AVAILABLE',
              },
              data: { status: 'SOLD', bookingId: booking.id },
            });
            if (taken.count !== run.length) throw new Error('seat taken'); // a real booking won
            await tx.ticket.createMany({
              data: run.map((s) => {
                const checkedIn = past && randomInt(5) > 0;
                return {
                  bookingId: booking.id,
                  showtimeId: showtime.id,
                  seatId: s.seatId,
                  code: ticketCode(),
                  status: checkedIn ? ('CHECKED_IN' as const) : ('ISSUED' as const),
                  checkedInAt: checkedIn
                    ? new Date(showtime.startsAt.getTime() - randomInt(20) * MINUTE)
                    : null,
                  checkedInById: checkedIn ? (checker?.id ?? null) : null,
                  createdAt: paidAt,
                  updatedAt: paidAt,
                };
              }),
            });
            await tx.payment.create({
              data: {
                bookingId: booking.id,
                provider,
                txnRef: `DEMO${code}`,
                amount: total,
                status: 'SUCCESS',
                vnpTransactionNo: provider === 'VNPAY' ? `9${digits(11)}` : null,
                providerTransactionId: `DEMO-${provider}-${code}`,
                // payments_momo_request_id_check: a MoMo payment always has its requestId.
                providerRequestId: provider === 'MOMO' ? `DEMO-REQ-${code}` : null,
                bankCode: provider === 'VNPAY' ? 'NCB' : null,
                responseCode: provider === 'VNPAY' ? '00' : null,
                processedAt: paidAt,
                createdAt: booked,
                updatedAt: paidAt,
              },
            });
            await tx.loyaltyPointLedger.create({
              data: {
                userId: user.id,
                delta: earned,
                reason: 'EARN',
                bookingId: booking.id,
                expiresAt: new Date(paidAt.getTime() + LOYALTY.pointsValidDays * DAY),
                createdAt: paidAt,
              },
            });
            return true;
          })
          .catch((error: unknown) => {
            if (error instanceof Error && error.message === 'seat taken') return false;
            throw error;
          });
        if (!ok) continue;
        bookingCount++;
        spend += total;
        points += earned;
        if (showtime.endsAt.getTime() < now) watched.push(showtime);
      }
      await prisma.user.update({
        where: { id: user.id },
        data: { lifetimeSpend: spend, pointsBalance: points, tier: tierFor(spend) },
      });

      // About two in three viewers rate what they saw (one review per movie, as the API allows).
      for (const { movieId, endsAt } of watched) {
        if (randomInt(3) === 0 || reviewed.has(`${user.id}:${movieId}`)) continue;
        reviewed.add(`${user.id}:${movieId}`);
        const rating = pick([5, 5, 5, 4, 4, 4, 4, 3, 3, 2, 1]);
        const at = new Date(
          Math.min(now - MINUTE, endsAt.getTime() + (30 + randomInt(48 * 60)) * MINUTE),
        );
        await prisma.review.create({
          data: {
            userId: user.id,
            movieId,
            rating,
            content: pick(REVIEWS[rating]!),
            createdAt: at,
            updatedAt: at,
          },
        });
      }
    }

    const movieIds = [...new Set([...reviewed].map((key) => key.split(':')[1]!))];
    await recountReviews(prisma, movieIds);
    console.log(
      `Added ${USER_COUNT} demo users (${EMAIL_DOMAIN}), ${bookingCount} bookings, ` +
        `${reviewed.size} reviews on ${movieIds.length} movies`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

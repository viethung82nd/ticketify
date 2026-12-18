import { randomBytes } from 'node:crypto';
import { Role } from '@ticketify/shared';
import type { PrismaClient } from '../../generated/prisma/client';
import type { PasswordHasher } from '../auth/password/password-hasher';
import { DEMO_CINEMAS, demoCinemaCode, demoRooms } from './config';
import { DemoModeRefused } from './demo-guard';
import type { RosterLine } from './roster';
import { buildRoomLayout, type SeedRoom } from './showtime-plan';

/** Every demo account, and so every demo row reached through one, has an e-mail at this domain. */
export const DEMO_EMAIL_DOMAIN = 'demo.local';
export const isDemoEmail = (email: string): boolean =>
  email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
/** SQL LIKE pattern of a demo e-mail. */
export const DEMO_EMAIL_LIKE = `%@${DEMO_EMAIL_DOMAIN}`;

export const DEMO_CUSTOMERS = 150;

const FAMILY = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng'];
const MIDDLE = ['Văn', 'Thị', 'Minh', 'Thanh', 'Ngọc', 'Hữu', 'Quốc', 'Thu', 'Gia', 'Bảo'];
const GIVEN = ['An', 'Bình', 'Châu', 'Dũng', 'Hà', 'Hải', 'Khoa', 'Lan', 'Linh', 'Mai', 'Nam'];
const fullNameOf = (i: number) =>
  `${FAMILY[i % FAMILY.length]} ${MIDDLE[(i * 7) % MIDDLE.length]} ${GIVEN[(i * 3) % GIVEN.length]}`;

/** Counters the demo cashiers use: Q01, Q02 come with the cinema (afternoon and evening overlap). */
const DEMO_COUNTERS = ['Q01', 'Q02'];

export interface DemoCinema {
  id: string;
  code: string;
  rooms: SeedRoom[];
  /**
   * The cinema's branch manager (quanly.demo-0N@demo.local, CINEMA_MANAGER, PIN from
   * DEMO_MANAGER_PIN), its one active manager: approves its tills, refunds, exchanges and stock.
   */
  managerId: string;
  cashiers: { id: string; shift: string }[];
  doorStaffId: string;
  counterIds: string[];
}

export interface DemoCast {
  customerIds: string[];
  cinemas: DemoCinema[];
}

/**
 * Creates (or finds) the demo cast: customers, and the first `cinemaCount` demo cinemas
 * (DEMO-01.., `is_demo`, config.ts) with their rooms and seats, the three usual shift templates
 * and counters Q01, Q02 (made with any cinema), a branch manager as the one active manager, a
 * door checker for every room and enough cashiers to meet every template's `min_counter_staff`,
 * one template each. Static data, upserted directly; the passwords are random and never stored
 * in clear: nobody signs in as a demo account. A cinema with a demo code that is not a demo
 * cinema is never taken over: `DemoModeRefused`.
 */
export async function ensureDemoCast(
  prisma: PrismaClient,
  hasher: PasswordHasher,
  options: {
    managerPin: string;
    cinemaCount: number;
    now: Date;
    /** The rooms of the cinema at `index`; config.ts unless a test gives smaller ones. */
    rooms?: (index: number) => SeedRoom[];
  },
): Promise<DemoCast> {
  let passwordHash: string | undefined;
  const upsertUser = async (email: string, fullName: string, role: Role) => {
    const found = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (found) return found.id;
    passwordHash ??= await hasher.hash(randomBytes(32).toString('base64url'));
    const created = await prisma.user.create({
      data: { email, fullName, role, passwordHash },
      select: { id: true },
    });
    return created.id;
  };

  const customerIds: string[] = [];
  for (let i = 1; i <= DEMO_CUSTOMERS; i++) {
    const email = `khach${String(i).padStart(3, '0')}@${DEMO_EMAIL_DOMAIN}`;
    customerIds.push(await upsertUser(email, fullNameOf(i), Role.USER));
  }
  const managerPinHash = await hasher.hash(options.managerPin);

  const cinemas: DemoCinema[] = [];
  const roomsOf = options.rooms ?? demoRooms;
  for (let index = 0; index < Math.min(options.cinemaCount, DEMO_CINEMAS.length); index++) {
    const code = demoCinemaCode(index);
    const { district } = DEMO_CINEMAS[index]!;
    const existing = await prisma.cinema.findUnique({ where: { code } });
    if (existing && !existing.isDemo) {
      throw new DemoModeRefused(`Refusing to touch demo data: cinema ${code} is not a demo cinema`);
    }
    const cinema =
      existing ??
      (await prisma.cinema.create({
        data: {
          code,
          name: `Ticketify Demo ${district}`,
          address: `Địa chỉ demo, ${district}, TP. Hồ Chí Minh`,
          status: 'ACTIVE',
          isDemo: true,
        },
      }));
    const slug = code.toLowerCase();
    const managerId = await upsertUser(
      `quanly.${slug}@${DEMO_EMAIL_DOMAIN}`,
      `Quản lý demo ${district}`,
      Role.CINEMA_MANAGER,
    );
    // The PIN is read from the environment on every run: a changed DEMO_MANAGER_PIN takes effect.
    await prisma.user.update({ where: { id: managerId }, data: { managerPinHash } });
    await prisma.$transaction(async (tx) => {
      const active = await tx.cinemaManager.findFirst({
        where: { cinemaId: cinema.id, unassignedAt: null },
      });
      if (active?.userId === managerId) return;
      if (active) {
        // A backfill's clock may be in the past: never before the assignment began (CHECK).
        const at = Math.max(options.now.getTime(), active.assignedAt.getTime());
        await tx.cinemaManager.update({
          where: { id: active.id },
          data: { unassignedAt: new Date(at) },
        });
      }
      await tx.cinemaManager.create({ data: { cinemaId: cinema.id, userId: managerId } });
    });
    for (const spec of roomsOf(index)) {
      const room = await prisma.room.upsert({
        where: { cinemaId_name: { cinemaId: cinema.id, name: spec.name } },
        update: {},
        create: { cinemaId: cinema.id, name: spec.name, rows: spec.rows, cols: spec.cols },
      });
      await prisma.seat.createMany({
        data: buildRoomLayout(spec.rows, spec.cols).map((seat) => ({ roomId: room.id, ...seat })),
        skipDuplicates: true,
      });
    }
    const member = async (email: string, name: string, role: Role) => {
      const id = await upsertUser(email, name, role);
      await prisma.cinemaStaff.createMany({
        data: [{ userId: id, cinemaId: cinema.id }],
        skipDuplicates: true,
      });
      return id;
    };
    const rooms = await prisma.room.findMany({
      where: { cinemaId: cinema.id },
      select: { id: true },
    });
    const templates = await prisma.shiftTemplate.findMany({
      where: { cinemaId: cinema.id, isActive: true },
      orderBy: { startTime: 'asc' },
    });
    // Counters are static data; Q01, Q02 come with the cinema (trigger), made here if removed.
    for (const [i, counterCode] of DEMO_COUNTERS.entries()) {
      await prisma.counter.upsert({
        where: { cinemaId_code: { cinemaId: cinema.id, code: counterCode } },
        update: {},
        create: { cinemaId: cinema.id, code: counterCode, name: `Quầy ${i + 1}` },
      });
    }
    const counters = await prisma.counter.findMany({
      where: { cinemaId: cinema.id, code: { in: DEMO_COUNTERS } },
      select: { id: true },
      orderBy: { code: 'asc' },
    });

    const doorStaffId = await member(
      `soatve.${slug}@${DEMO_EMAIL_DOMAIN}`,
      `Soát vé demo ${district}`,
      Role.TICKET_CHECKER,
    );
    await prisma.staffRoomScope.createMany({
      data: rooms.map((room) => ({ userId: doorStaffId, roomId: room.id })),
      skipDuplicates: true,
    });
    const cashiers: DemoCinema['cashiers'] = [];
    for (const template of templates) {
      for (let k = 0; k < Math.max(1, template.minCounterStaff); k++) {
        const n = cashiers.length + 1;
        const id = await member(
          `quay${n}.${slug}@${DEMO_EMAIL_DOMAIN}`,
          `Thu ngân demo ${n} ${district}`,
          Role.POS_STAFF,
        );
        cashiers.push({ id, shift: template.name });
      }
    }
    cinemas.push({
      id: cinema.id,
      code,
      rooms: roomsOf(index),
      managerId,
      cashiers,
      doorStaffId,
      counterIds: counters.map((counter) => counter.id),
    });
  }
  return { customerIds, cinemas };
}

/** Each cashier works their one template every day. */
export const demoRosterLines = (cinemas: readonly DemoCinema[]): RosterLine[] =>
  cinemas.flatMap((cinema) =>
    cinema.cashiers.map((cashier) => ({
      userId: cashier.id,
      cinemaId: cinema.id,
      shifts: [cashier.shift],
    })),
  );

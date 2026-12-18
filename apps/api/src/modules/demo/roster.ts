import {
  addDays,
  cinemaDateOf,
  cinemaDayRange,
  shiftWindowOf,
  type TimeWindow,
  windowsOverlap,
} from '@ticketify/shared';
import type { PrismaClient } from '../../generated/prisma/client';

/** Rosters are kept from yesterday (its Tối covers 00:00–01:00 today) to this many days ahead. */
export const ROSTER_DAYS_AHEAD = 14;

export interface RosterLine {
  userId: string;
  cinemaId: string;
  /** Shift template names of that cinema the person works every day. */
  shifts: readonly string[];
}

const hhmm = (time: Date) => time.toISOString().slice(11, 16);

/**
 * UC-M10: puts each person on their shifts every day from `from` (default: yesterday) for `days`
 * days (default: to ROSTER_DAYS_AHEAD days ahead), as the seed always did. A shift that would
 * overlap an ACTIVE assignment of that person (an earlier run, or the manager's own plan) is
 * skipped, so running again adds only the new days. Returns how many assignments were made.
 */
export async function rosterShifts(
  prisma: PrismaClient,
  options: { now: Date; timeZone: string; lines: RosterLine[]; from?: string; days?: number },
): Promise<number> {
  const { now, timeZone, lines } = options;
  if (lines.length === 0) return 0;
  const first = options.from ?? addDays(cinemaDateOf(now, timeZone), -1);
  const days = Array.from({ length: options.days ?? ROSTER_DAYS_AHEAD + 2 }, (_, d) =>
    addDays(first, d),
  );
  const templates = await prisma.shiftTemplate.findMany({
    where: { cinemaId: { in: lines.map((line) => line.cinemaId) }, isActive: true },
  });
  const planned: (TimeWindow & { userId: string })[] = await prisma.staffShift.findMany({
    where: {
      userId: { in: lines.map((line) => line.userId) },
      status: 'ACTIVE',
      endAt: { gt: cinemaDayRange(days[0]!, timeZone).from },
      startAt: { lt: cinemaDayRange(days.at(-1)!, timeZone).to },
    },
    select: { userId: true, startAt: true, endAt: true },
  });
  const data = [];
  for (const { userId, cinemaId, shifts } of lines) {
    for (const date of days) {
      for (const name of shifts) {
        const template = templates.find((t) => t.cinemaId === cinemaId && t.name === name);
        if (!template) continue;
        const window = shiftWindowOf(
          date,
          hhmm(template.startTime),
          hhmm(template.endTime),
          timeZone,
        );
        if (planned.some((p) => p.userId === userId && windowsOverlap(p, window))) continue;
        planned.push({ userId, ...window });
        data.push({
          cinemaId,
          userId,
          shiftId: template.id,
          date: new Date(date),
          createdAt: now,
          ...window,
        });
      }
    }
  }
  await prisma.staffShift.createMany({ data });
  return data.length;
}

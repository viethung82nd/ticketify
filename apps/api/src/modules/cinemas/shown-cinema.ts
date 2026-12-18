import { CinemaStatus } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';

/**
 * The one rule for customers and demo cinemas (`is_demo`, docs/development/demo.md): with
 * DEMO_MODE off a demo cinema is not there for them, so every customer endpoint answers 404 for
 * it and its showtimes, seat maps and bookings, as for a missing one. Staff and manager endpoints
 * do not use it.
 */
export const customerSees = (cinema: { isDemo: boolean }, demoMode: boolean): boolean =>
  demoMode || !cinema.isDemo;

/** The same rule as a Prisma filter, for ACTIVE cinemas (the customer lists and pages). */
export const shownCinema = (demoMode: boolean): Prisma.CinemaWhereInput =>
  demoMode ? { status: CinemaStatus.ACTIVE } : { status: CinemaStatus.ACTIVE, isDemo: false };

import {
  addDays,
  cinemaDateOf,
  cinemaDayRange,
  cinemaInstantOf,
  cinemaTimeOf,
  shiftChainEnd,
  shiftWindowOf,
  toCinemaIso,
  utcOffsetMinutes,
  windowsOverlap,
} from '@ticketify/shared';
import { FakeClock } from '../../infra/clock/testing/fake-clock';

// Shared with the web app: the admin form turns "date + time in the cinema" into an instant
// with these, and the movie page shows times with them.

const instant = (iso: string): Date => new FakeClock(iso).now();
const VN = 'Asia/Ho_Chi_Minh';

describe('cinema time helpers (@ticketify/shared)', () => {
  it('reads date, time and offset in Vietnam (UTC+7)', () => {
    const at = instant('2026-11-01T16:30:00Z'); // 23:30 Sunday in Vietnam

    expect(utcOffsetMinutes(at, VN)).toBe(420);
    expect(cinemaDateOf(at, VN)).toBe('2026-11-01');
    expect(cinemaTimeOf(at, VN)).toBe('23:30');
    expect(cinemaDateOf(instant('2026-11-01T17:00:00Z'), VN)).toBe('2026-11-02');
  });

  it('turns a wall-clock date + time into the instant and an ISO string with offset', () => {
    const at = cinemaInstantOf('2026-11-02', '19:30', VN);

    expect(at.toISOString()).toBe('2026-11-02T12:30:00.000Z');
    expect(toCinemaIso(at, VN)).toBe('2026-11-02T19:30:00+07:00');
  });

  it('round-trips midnight and the last minute of a day', () => {
    expect(cinemaInstantOf('2026-11-02', '00:00', VN).toISOString()).toBe(
      '2026-11-01T17:00:00.000Z',
    );
    expect(toCinemaIso(cinemaInstantOf('2026-11-02', '23:59', VN), VN)).toBe(
      '2026-11-02T23:59:00+07:00',
    );
  });

  it('uses the time-zone database, so DST zones get the right offset', () => {
    const ny = 'America/New_York';
    // 2026-11-01 is the US fall-back day: 00:00 is EDT (-4), 12:00 is EST (-5).
    expect(toCinemaIso(cinemaInstantOf('2026-11-01', '00:00', ny), ny)).toBe(
      '2026-11-01T00:00:00-04:00',
    );
    expect(toCinemaIso(cinemaInstantOf('2026-11-01', '12:00', ny), ny)).toBe(
      '2026-11-01T12:00:00-05:00',
    );
    const { from, to } = cinemaDayRange('2026-11-01', ny);
    expect((to.getTime() - from.getTime()) / 3_600_000).toBe(25);
  });

  it('adds calendar days across months and years', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31');
  });

  it('places a roster shift on the wall clock; an end not after the start is the next day', () => {
    const evening = shiftWindowOf('2026-12-13', '18:00', '01:00', VN);
    expect(evening.startAt.toISOString()).toBe('2026-12-13T11:00:00.000Z');
    expect(evening.endAt.toISOString()).toBe('2026-12-13T18:00:00.000Z');
    const afternoon = shiftWindowOf('2026-12-13', '14:00', '20:00', VN);
    const morning = shiftWindowOf('2026-12-13', '08:00', '14:00', VN);
    const nextNight = shiftWindowOf('2026-12-14', '00:00', '06:00', VN);
    expect(windowsOverlap(afternoon, evening)).toBe(true);
    expect(windowsOverlap(evening, nextNight)).toBe(true);
    // Touching ends do not overlap.
    expect(windowsOverlap(morning, afternoon)).toBe(false);
    expect(windowsOverlap(morning, evening)).toBe(false);
  });

  it('ends a run of back-to-back shifts at the last one that starts before the run ends', () => {
    const day = (start: string, end: string) => shiftWindowOf('2026-12-13', start, end, VN);
    const morning = day('08:00', '14:00');
    const afternoon = day('14:00', '20:00');
    expect(shiftChainEnd(morning, [afternoon])).toBe(afternoon);
    // A break: the run stops at 14:00.
    expect(shiftChainEnd(morning, [day('16:00', '22:00')])).toBe(morning);
    // Across midnight, and the others in any order.
    const night = day('20:00', '01:00');
    expect(shiftChainEnd(morning, [night, afternoon])).toBe(night);
    // Overlapping (Chiều + Tối) joins too; one inside the run does not end it.
    const evening = day('18:00', '01:00');
    expect(shiftChainEnd(afternoon, [day('15:00', '16:00'), evening])).toBe(evening);
    expect(shiftChainEnd(morning, [])).toBe(morning);
  });
});

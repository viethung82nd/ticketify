import { AgeRating } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { ageNotices, endsAfterCurfew } from './age-notices';

// Times are Vietnam time (+07:00).
const at = (start: string, end: string) => ({
  startsAt: `2026-12-12T${start}:00+07:00`,
  endsAt: `2026-12-12T${end}:00+07:00`,
});

describe('endsAfterCurfew', () => {
  it('22:00 sharp is still fine, one minute later is not', () => {
    expect(endsAfterCurfew(...(Object.values(at('20:00', '22:00')) as [string, string]))).toBe(
      false,
    );
    expect(endsAfterCurfew(...(Object.values(at('20:00', '22:01')) as [string, string]))).toBe(
      true,
    );
  });

  it('a showtime past midnight or starting in the small hours is late', () => {
    expect(endsAfterCurfew('2026-12-12T23:30:00+07:00', '2026-12-13T01:30:00+07:00')).toBe(true);
    expect(endsAfterCurfew(...(Object.values(at('00:10', '02:00')) as [string, string]))).toBe(
      true,
    );
  });
});

describe('ageNotices', () => {
  it('T13 and above ask for an ID', () => {
    expect(ageNotices(AgeRating.T13, at('14:00', '16:00'))).toHaveLength(1);
    expect(ageNotices(AgeRating.T18, at('14:00', '16:00'))).toHaveLength(1);
    expect(ageNotices(AgeRating.P, at('14:00', '16:00'))).toEqual([]);
  });

  it('P, K and T13 ending after 22:00 add the children reminder', () => {
    expect(ageNotices(AgeRating.P, at('20:30', '22:30'))).toHaveLength(1);
    expect(ageNotices(AgeRating.T13, at('20:30', '22:30'))).toHaveLength(2);
  });

  it('T16 and T18 get no children reminder', () => {
    expect(ageNotices(AgeRating.T16, at('20:30', '22:30'))).toHaveLength(1);
  });
});

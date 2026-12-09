import {
  type PriceContext,
  pickPriceRule,
  type RuleCandidate,
  specificityOf,
  timeSlotOf,
} from '@ticketify/shared';

const CINEMA = '00000000-0000-7000-8000-00000000c1a0';
const OTHER_CINEMA = '00000000-0000-7000-8000-00000000c1a1';

const ctx: PriceContext = {
  cinemaId: CINEMA,
  dayOfWeek: 6,
  member: false,
  roomFormat: 'IMAX',
  seatType: 'VIP',
  dayType: 'WEEKEND',
  timeSlot: 'PRIME',
  date: '2026-12-05',
};

let next = 0;
const rule = (overrides: Partial<RuleCandidate> = {}): RuleCandidate => {
  next += 1;
  return {
    id: `00000000-0000-7000-8000-${String(next).padStart(12, '0')}`,
    cinemaId: null,
    dayOfWeek: null,
    membersOnly: false,
    roomFormat: null,
    seatType: null,
    dayType: null,
    timeSlot: null,
    priority: 0,
    validFrom: '2026-01-01',
    validTo: null,
    isActive: true,
    price: 100_000,
    ...overrides,
  };
};

describe('timeSlotOf (UC-A06)', () => {
  it.each([
    ['06:00', 'MORNING'],
    ['11:59', 'MORNING'],
    ['12:00', 'AFTERNOON'],
    ['16:59', 'AFTERNOON'],
    ['17:00', 'PRIME'],
    ['21:59', 'PRIME'],
    ['22:00', 'LATE_NIGHT'],
    ['23:59', 'LATE_NIGHT'],
    ['00:00', 'LATE_NIGHT'],
    ['05:59', 'LATE_NIGHT'],
  ])('%s is %s', (time, slot) => {
    expect(timeSlotOf(time)).toBe(slot);
  });
});

describe('pickPriceRule (UC-A06)', () => {
  it('returns undefined when nothing matches', () => {
    expect(pickPriceRule([rule({ roomFormat: 'F2D' })], ctx)).toBeUndefined();
    expect(pickPriceRule([], ctx)).toBeUndefined();
  });

  it('every named condition must match; null matches anything', () => {
    const any = rule();
    expect(pickPriceRule([any], ctx)).toBe(any);
    expect(pickPriceRule([rule({ seatType: 'STANDARD' })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ dayType: 'WEEKDAY' })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ timeSlot: 'MORNING' })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ cinemaId: OTHER_CINEMA })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ dayOfWeek: 1 })], ctx)).toBeUndefined();
    const here = rule({ cinemaId: CINEMA, dayOfWeek: 6 });
    expect(pickPriceRule([here], ctx)).toBe(here);
  });

  it('a members-only rule matches only member prices, and beats the same rule for everyone', () => {
    const everyone = rule({ dayOfWeek: 6 });
    const members = rule({ dayOfWeek: 6, membersOnly: true });
    expect(pickPriceRule([members], ctx)).toBeUndefined();
    expect(pickPriceRule([everyone, members], ctx)).toBe(everyone);
    expect(pickPriceRule([everyone, members], { ...ctx, member: true })).toBe(members);
    expect(specificityOf(members)).toBe(2);
  });

  it('a cinema rule beats the chain-wide one of the same priority (more specific)', () => {
    const chain = rule({ seatType: 'VIP' });
    const local = rule({ seatType: 'VIP', cinemaId: CINEMA });
    expect(pickPriceRule([chain, local], ctx)).toBe(local);
    expect(pickPriceRule([chain, local], { ...ctx, cinemaId: OTHER_CINEMA })).toBe(chain);
  });

  it('skips inactive rules and rules outside their dates (both ends inclusive)', () => {
    expect(pickPriceRule([rule({ isActive: false })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ validFrom: '2026-12-06' })], ctx)).toBeUndefined();
    expect(pickPriceRule([rule({ validTo: '2026-12-04' })], ctx)).toBeUndefined();
    const edge = rule({ validFrom: '2026-12-05', validTo: '2026-12-05' });
    expect(pickPriceRule([edge], ctx)).toBe(edge);
  });

  it('higher priority first, then more specific, then smallest id; order-independent', () => {
    const general = rule({ priority: 1 });
    const specific = rule({ roomFormat: 'IMAX', seatType: 'VIP', timeSlot: 'PRIME' });
    const lessSpecific = rule({ roomFormat: 'IMAX' });
    expect(pickPriceRule([specific, general, lessSpecific], ctx)).toBe(general);
    expect(pickPriceRule([lessSpecific, specific], ctx)).toBe(specific);
    expect(pickPriceRule([specific, lessSpecific], ctx)).toBe(specific);

    const a = rule({ seatType: 'VIP' });
    const b = rule({ dayType: 'WEEKEND' });
    expect(pickPriceRule([b, a], ctx)).toBe(a);
    expect(pickPriceRule([a, b], ctx)).toBe(a);
  });

  it('specificity counts named conditions', () => {
    expect(specificityOf(rule())).toBe(0);
    expect(specificityOf(rule({ roomFormat: 'IMAX', timeSlot: 'PRIME' }))).toBe(2);
    expect(specificityOf(rule({ cinemaId: CINEMA, dayOfWeek: 0 }))).toBe(2);
  });
});

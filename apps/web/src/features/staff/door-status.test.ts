import { describe, expect, it } from 'vitest';
import { doorStatus, followDoor, pickDoorShowtime, waitLabel } from './door-status';

const showtime = { startsAt: '2026-12-12T12:00:00.000Z', endsAt: '2026-12-12T14:00:00.000Z' };
const at = (iso: string) => Date.parse(iso);

describe('doorStatus', () => {
  it('opens 25 minutes before the start, plays from the start, ends at endsAt', () => {
    expect(doorStatus(showtime, at('2026-12-12T11:34:59.000Z'))).toBe('soon');
    expect(doorStatus(showtime, at('2026-12-12T11:35:00.000Z'))).toBe('open');
    expect(doorStatus(showtime, at('2026-12-12T12:00:00.000Z'))).toBe('playing');
    expect(doorStatus(showtime, at('2026-12-12T13:59:59.000Z'))).toBe('playing');
    expect(doorStatus(showtime, at('2026-12-12T14:00:00.000Z'))).toBe('ended');
  });
});

describe('pickDoorShowtime', () => {
  const room = { id: 'r1' };
  // 17:30 and 21:00 in Hanoi, the case seen at the door at 18:50.
  const early = {
    id: 'a',
    room,
    startsAt: '2026-12-12T10:30:00.000Z',
    endsAt: '2026-12-12T12:45:00.000Z',
  };
  const late = {
    id: 'b',
    room,
    startsAt: '2026-12-12T14:00:00.000Z',
    endsAt: '2026-12-12T16:10:00.000Z',
  };

  it('takes the open showtime, else the one playing, else the next to open', () => {
    expect(pickDoorShowtime([late, early], at('2026-12-12T10:10:00.000Z'))?.id).toBe('a');
    expect(pickDoorShowtime([late, early], at('2026-12-12T11:50:00.000Z'))?.id).toBe('a');
    expect(pickDoorShowtime([late, early], at('2026-12-12T13:00:00.000Z'))?.id).toBe('b');
    expect(pickDoorShowtime([late, early], at('2026-12-12T13:40:00.000Z'))?.id).toBe('b');
    expect(pickDoorShowtime([late, early], at('2026-12-12T17:00:00.000Z'))).toBeNull();
  });

  it('does not guess between two rooms open at once', () => {
    const other = { ...early, id: 'c', room: { id: 'r2' } };
    expect(pickDoorShowtime([early, other], at('2026-12-12T10:10:00.000Z'))).toBeNull();
    expect(
      pickDoorShowtime(
        [late, { ...late, id: 'd', room: { id: 'r2' } }],
        at('2026-12-12T13:00:00.000Z'),
      ),
    ).toBeNull();
  });

  it('stays on a showtime still playing and only suggests the next one once it opens', () => {
    // 13:40: `early` ended at 12:45, so take `late`, which opened at 13:35.
    expect(followDoor(early, [early, late], at('2026-12-12T13:40:00.000Z'))).toEqual({
      showtime: late,
      suggest: null,
    });
    // The same room, `early` still playing (latecomers) while `next` opens: stay, suggest.
    const next = {
      ...late,
      startsAt: '2026-12-12T12:20:00.000Z',
      endsAt: '2026-12-12T14:30:00.000Z',
    };
    expect(followDoor(early, [early, next], at('2026-12-12T12:00:00.000Z'))).toEqual({
      showtime: early,
      suggest: next,
    });
    // Before `next` opens there is nothing to suggest.
    expect(followDoor(early, [early, next], at('2026-12-12T11:50:00.000Z')).suggest).toBeNull();
    // Once `early` ends, the door moves on by itself.
    expect(followDoor(early, [early, next], at('2026-12-12T12:45:00.000Z')).showtime).toBe(next);
    // Nothing watched yet: pick.
    expect(followDoor(null, [early, next], at('2026-12-12T12:00:00.000Z')).showtime).toBe(next);
  });

  it('says the wait in minutes, then hours', () => {
    expect(waitLabel(12 * 60_000)).toBe('12 phút');
    expect(waitLabel(65 * 60_000)).toBe('1 giờ 05 phút');
  });
});

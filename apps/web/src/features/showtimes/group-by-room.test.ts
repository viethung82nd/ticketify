import type { ShowtimeListItem } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { groupByRoom } from './group-by-room';

const showtime = (id: string, room: string, cinema = 'Trung tâm'): ShowtimeListItem => ({
  id,
  startsAt: '2026-12-07T02:00:00Z',
  endsAt: '2026-12-07T04:00:00Z',
  cinema: { id: `cinema-${cinema}`, code: 'X', name: cinema },
  room: { id: `room-${room}`, name: room },
  isSpecial: false,
  audio: 'SUBTITLED',
  availableSeats: 10,
  totalSeats: 100,
});

describe('groupByRoom', () => {
  it('keeps rooms in first-seen order and times in the given order', () => {
    const groups = groupByRoom([
      showtime('a', 'Phòng 2'),
      showtime('b', 'Phòng 1'),
      showtime('c', 'Phòng 2'),
    ]);
    expect(groups.map(([room, list]) => [room, list.map((s) => s.id)])).toEqual([
      ['Trung tâm · Phòng 2', ['a', 'c']],
      ['Trung tâm · Phòng 1', ['b']],
    ]);
  });

  it('keeps rooms of the same name in different cinemas apart', () => {
    const groups = groupByRoom([showtime('a', 'Phòng 1'), showtime('b', 'Phòng 1', 'Thủ Đức')]);
    expect(groups.map(([room]) => room)).toEqual(['Trung tâm · Phòng 1', 'Thủ Đức · Phòng 1']);
  });

  it('gives nothing for no showtimes', () => {
    expect(groupByRoom([])).toEqual([]);
  });
});

import { type CheckedTicket, CheckInResult } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { verdictText, verdictTone } from './verdict-text';

const ticket: CheckedTicket = {
  code: 'ABC',
  seatLabel: 'E7',
  seatType: 'VIP',
  status: 'CHECKED_IN',
  movieTitle: 'Phim',
  roomName: 'Phòng 2',
  // 19:30 in Hanoi.
  showtimeStartsAt: '2026-12-12T12:30:00.000Z',
  showtimeId: '01a3a1aa-0000-7000-8000-000000000000',
  bookingCode: 'BK1',
  checkedInAt: '2026-12-12T12:02:00.000Z',
  checkedInByName: 'Lan',
};

describe('verdictText', () => {
  it('says when and by whom a used ticket went in, in amber', () => {
    const used = verdictText({ result: CheckInResult.ALREADY_USED, ticket }, null);
    expect(used.title).toBe('VÉ ĐÃ SOÁT RỒI');
    expect(used.detail).toBe('Đã soát lúc 19:02 12/12 · Lan');
    expect(verdictTone(CheckInResult.ALREADY_USED)).toBe('warn');
    expect(verdictTone(CheckInResult.TOO_EARLY)).toBe('warn');
  });

  it('names the other room, else the other showtime, with its door time', () => {
    const wrong = { result: CheckInResult.WRONG_SHOWTIME, ticket };
    expect(verdictText(wrong, { roomName: 'Phòng A' }).title).toBe('KHÔNG CHO VÀO — SAI PHÒNG');
    const showtime = verdictText(wrong, { roomName: 'Phòng 2' });
    expect(showtime.title).toBe('KHÔNG CHO VÀO — SAI SUẤT');
    expect(showtime.detail).toBe('Vé suất 19:30 12/12 · Phòng 2 · Phim');
    expect(showtime.hint).toContain('lúc 19:05');
  });

  it('stops every ticket that may not go in, in red', () => {
    for (const result of [
      CheckInResult.WRONG_SHOWTIME,
      CheckInResult.VOID,
      CheckInResult.NOT_FOUND,
      CheckInResult.UNPAID,
    ]) {
      expect(verdictTone(result)).toBe('stop');
    }
    expect(verdictTone(CheckInResult.OK)).toBe('ok');
    expect(verdictText({ result: CheckInResult.UNPAID }, null).hint).toContain('quầy');
  });
});

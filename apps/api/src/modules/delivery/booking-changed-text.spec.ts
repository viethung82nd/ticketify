import { bookingChangedPayloadSchema } from '../../infra/outbox/outbox-payloads';
import type { DeliveryBooking } from './booking-delivery';
import { bookingChangedText } from './delivery-text';

const booking = {
  id: '01a17e75-7100-7679-b8b1-000000000001',
  code: 'K7PX3MQ9TA',
  movie: { title: 'Phim Thử' },
  showtime: {
    id: '01a17e75-7100-7679-b8b1-0000000000a1',
    startsAt: new Date('2026-12-03T12:00:00Z'),
  },
  cinema: { name: 'Rạp Một' },
  room: { name: 'Phòng 2' },
  seats: [{ label: 'A1' }, { label: 'A2' }],
} as unknown as DeliveryBooking;

const payload = (extra: Record<string, unknown>) =>
  bookingChangedPayloadSchema.parse({
    bookingId: booking.id,
    bookingCode: booking.code,
    userId: '01a17e75-7100-7679-b8b1-0000000000e1',
    showtimeId: booking.showtime.id,
    ...extra,
  });

/** UC-M02 / M04 / M05: what the customer is told when the cinema changes a paid booking. */
describe('bookingChangedText', () => {
  it('room changed: old and new room, same time and seats', () => {
    const text = bookingChangedText(
      booking,
      payload({ change: 'ROOM_CHANGED', previous: 'Phòng 1' }),
      'Asia/Ho_Chi_Minh',
    );
    expect(text.type).toBe('BOOKING_CHANGED');
    expect(text.body).toContain('từ Phòng 1 sang Phòng 2');
    expect(text.body).toContain('A1, A2');
    expect(text.data).toMatchObject({ bookingCode: 'K7PX3MQ9TA', change: 'ROOM_CHANGED' });
  });

  it('refunded: the amount and how', () => {
    const text = bookingChangedText(
      booking,
      payload({ change: 'REFUNDED', amount: 180_000, method: 'tiền mặt' }),
      'Asia/Ho_Chi_Minh',
    );
    expect(text.body).toContain('tiền mặt');
    expect(text.body).toMatch(/180[.,\s]000/);
  });

  it('an unknown change is refused by the payload schema', () => {
    expect(() => payload({ change: 'SOMETHING' })).toThrow();
  });
});
